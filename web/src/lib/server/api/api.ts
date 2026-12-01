/**
 * The HTTP API of protocol v1 (P0.3): a fetch-style handler that takes a
 * `Request` and gives a `Response`, so Vitest drives it directly and the Node
 * server (`web/server/api.ts`) serves it ahead of SvelteKit.
 *
 * Before any route, unsafe requests from pages on other origins are refused
 * and unsafe requests are rate-limited, per guest or, without a session, per
 * network. Errors are `{"detail": …}` with a status code. Nothing here is
 * cached: every answer is one guest's own.
 *
 *   GET    /api/config    what a client needs to know before anything else
 *   POST   /api/session   the guest this client is, made on its first visit
 *   PATCH  /api/guest     take a new callsign
 *   DELETE /api/guest     burn this identity
 *   POST   /api/rooms     make a room (P2.1)
 *   POST   /api/rooms/quick            Drop a Line: a call of two
 *   POST   /api/rooms/{id}/voice       a member's token for the room's voice
 *   POST   /api/rooms/{id}/invites     a member makes another link (P2.2)
 *   POST   /api/rooms/{id}/invites/rotate          the host replaces every link
 *   DELETE /api/rooms/{id}/invites/{invite}        the host revokes one link
 */
import type * as p from '../../protocol-v1.ts';
import { clientAddress } from '../network.ts';
import {
	COOKIE_NAME,
	isLoopback,
	issueSession,
	originAllowed,
	publicRef,
	readSession,
	RENEW_AFTER_SECONDS,
	SESSION_SECONDS
} from './auth.ts';
import { CALLSIGN_MAX, CALLSIGN_MIN } from './callsigns.ts';
import { CLIENT_HEADER, clientKind } from './clients.ts';
import { HttpError } from './errors.ts';
import type { GuestRecord } from './guests.ts';
import {
	CreateInviteRequest,
	CreateRoomRequest,
	OLDEST_APP_BUILD,
	PROTOCOL_VERSION,
	RenameGuestRequest,
	RotateInvitesRequest
} from './protocol.ts';
import { FLOOR_SECONDS_RULE, isFloorSeconds } from '../room/floor.ts';
import type { Rooms } from '../room/rooms.ts';
import type { Site } from './site.ts';
import { describe, Invalid, parseJson, type Schema } from './validate.ts';

export const NO_SESSION_MESSAGE = 'Your session has ended. Reload the page to start a new one.';
export const OTHER_SITE_MESSAGE = 'Requests from other sites are not allowed.';
export const TOO_MANY_MESSAGE = 'Too many requests: wait a moment and try again.';
export const NO_ROOMS_MESSAGE = 'This server does not serve rooms.';
export const BAD_CALLSIGN_MESSAGE = `That callsign cannot be used. Use ${CALLSIGN_MIN} to ${CALLSIGN_MAX} letters and digits, with single spaces, hyphens or apostrophes between them.`;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** What the server knows about a request besides the request itself. */
export interface RequestInfo {
	/** The socket's remote address, before any `X-Forwarded-For`. */
	peer: string | null;
}

export type ApiHandler = (request: Request, info: RequestInfo) => Promise<Response>;

export interface ApiOptions {
	/** Origins besides the server's own whose pages may use the API, such as `https://example.com`. */
	allowedOrigins?: Iterable<string>;
	/** The room server; without one the room routes answer 503. */
	rooms?: Rooms | null;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }
	});
}

function errorResponse(error: HttpError): Response {
	const body: p.HttpError = { detail: error.message };
	return json(body, error.status, error.headers);
}

/** The cookies of a `Cookie` header, by name. */
export function parseCookies(header: string | null | undefined): Map<string, string> {
	const found = new Map<string, string>();
	for (const chunk of (header ?? '').split(';')) {
		const eq = chunk.indexOf('=');
		if (eq === -1) continue;
		const name = chunk.slice(0, eq).trim();
		if (name && !found.has(name)) found.set(name, chunk.slice(eq + 1).trim());
	}
	return found;
}

/** Secure everywhere except plain HTTP on this machine, where browsers would drop it. */
export function cookieIsSecure(url: URL, host: string | null): boolean {
	return !(['http:', 'ws:'].includes(url.protocol) && isLoopback(host ?? ''));
}

/** The `Set-Cookie` value of a session. */
export function sessionCookie(value: string, secure: boolean): string {
	return `${COOKIE_NAME}=${value}; HttpOnly; Max-Age=${SESSION_SECONDS}; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** The `Set-Cookie` that clears the session cookie, as a burned identity's answer carries. */
export function clearedSessionCookie(secure: boolean): string {
	return `${COOKIE_NAME}=; HttpOnly; Max-Age=0; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}

async function body<T>(request: Request, schema: Schema<T>): Promise<T> {
	const text = await request.text();
	if (!text) throw new HttpError(400, 'Invalid request: body: is required');
	try {
		return parseJson(schema, text);
	} catch (error) {
		if (!(error instanceof Invalid)) throw error;
		throw new HttpError(400, `Invalid request: ${describe(error.issues[0])}`);
	}
}

type Route = (request: Request, info: RequestInfo) => Promise<Response>;

/** A path and its routes by method. */
interface Entry {
	pattern: RegExp;
	methods: Partial<Record<string, Route>>;
}

export function createApi(site: Site, options: ApiOptions = {}): ApiHandler {
	const origins = new Set([...(options.allowedOrigins ?? [])].map((o) => o.replace(/\/+$/, '')));
	const limiters = site.limiters;
	const rooms = options.rooms ?? null;

	/** The network a request came from, as the key its limits are kept under. */
	function network(request: Request, info: RequestInfo): string {
		return site.network(clientAddress(info.peer, request.headers.get('x-forwarded-for')));
	}

	function sessionValue(request: Request): string | undefined {
		return parseCookies(request.headers.get('cookie')).get(COOKIE_NAME);
	}

	function tooMany(wait: number): HttpError {
		return new HttpError(429, TOO_MANY_MESSAGE, {
			'retry-after': String(Math.max(1, Math.round(wait)))
		});
	}

	/** A 429 when the guest (or, without a session, the network) sends too many unsafe requests. */
	function overLimit(request: Request, info: RequestInfo): HttpError | null {
		const session = readSession(site.secret, sessionValue(request), site.clock());
		const key = session ? `guest:${session.guestId}` : `network:${network(request, info)}`;
		return limiters.http.allow(key) ? null : tooMany(limiters.http.retryAfter(key));
	}

	async function guestOf(request: Request): Promise<GuestRecord> {
		const session = await site.sessionGuest(sessionValue(request));
		if (!session) throw new HttpError(401, NO_SESSION_MESSAGE);
		return session.guest;
	}

	function secure(request: Request): boolean {
		return cookieIsSecure(new URL(request.url), request.headers.get('host'));
	}

	const config: Route = async () => {
		const response: p.ConfigResponse = {
			protocol: PROTOCOL_VERSION,
			callsign_min: CALLSIGN_MIN,
			callsign_max: CALLSIGN_MAX,
			oldest_app_build: OLDEST_APP_BUILD
		};
		return json(response);
	};

	/** The guest this client is, made on the first visit, with a fresh session cookie. */
	const session: Route = async (request, info) => {
		const now = site.clock();
		const client = clientKind(request.headers.get(CLIENT_HEADER));
		const current = await site.sessionGuest(sessionValue(request));
		let guest = current?.guest ?? null;
		const created = guest === null;
		if (guest === null) {
			// Every guest made counts against the network, whatever cookie came with the
			// request: an old cookie of a burned identity makes a new guest too.
			const from = network(request, info);
			if (!limiters.newGuest.allow(from)) throw tooMany(limiters.newGuest.retryAfter(from));
			guest = await site.guests.create();
			site.counts.add('guest_made', client);
		}
		const headers: Record<string, string> = {};
		if (!current || now - current.issued > RENEW_AFTER_SECONDS) {
			headers['set-cookie'] = sessionCookie(
				issueSession(site.secret, guest.guestId, now),
				secure(request)
			);
		}
		site.counts.add('session', client);
		if (!created) await site.guests.seen(guest.guestId);
		const response: p.SessionResponse = {
			ref: publicRef(guest.guestId),
			callsign: guest.callsign,
			created
		};
		return json(response, 200, headers);
	};

	/** Take a new callsign: the one typed, or with `null` a new random one. */
	const renameGuest: Route = async (request) => {
		const asked = await body(request, RenameGuestRequest);
		const guest = await guestOf(request);
		const renamed = await site.rename(guest, asked.callsign);
		if (!renamed) throw new HttpError(400, BAD_CALLSIGN_MESSAGE);
		const response: p.GuestResponse = {
			ref: publicRef(renamed.guestId),
			callsign: renamed.callsign
		};
		return json(response);
	};

	/**
	 * Burn this identity (D-3): the session ends, every socket of the guest
	 * closes, and their row is erased with everything that names them.
	 */
	const burnGuest: Route = async (request) => {
		const guest = await guestOf(request);
		await site.burn(guest.guestId);
		site.counts.add('guest_burned', clientKind(request.headers.get(CLIENT_HEADER)));
		return new Response(null, {
			status: 204,
			headers: { 'set-cookie': clearedSessionCookie(secure(request)), 'cache-control': 'no-store' }
		});
	};

	function roomServer(): Rooms {
		if (rooms === null) throw new HttpError(503, NO_ROOMS_MESSAGE);
		return rooms;
	}

	/** A guest may make a few rooms at once, then one every half minute. */
	function mayMakeRoom(guest: GuestRecord): void {
		const key = `guest:${guest.guestId}`;
		if (!limiters.newRoom.allow(key)) throw tooMany(limiters.newRoom.retryAfter(key));
	}

	/** Make a room in a mode, ephemeral unless asked to be persistent, with a permanent invite. */
	const createRoom: Route = async (request) => {
		const asked = await body(request, CreateRoomRequest);
		if (asked.floor && !isFloorSeconds(asked.floor.seconds)) {
			throw new HttpError(400, `Invalid request: floor.seconds: ${FLOOR_SECONDS_RULE}`);
		}
		const guest = await guestOf(request);
		const server = roomServer();
		mayMakeRoom(guest);
		const made = await server.create(guest, asked.mode, asked.persistent, asked.floor);
		return json(made, 201);
	};

	/** Drop a Line: an ephemeral call of two with a one-time invite, ringing until the other joins. */
	const quickRoom: Route = async (request) => {
		const guest = await guestOf(request);
		const server = roomServer();
		mayMakeRoom(guest);
		return json(await server.quick(guest), 201);
	};

	/** A member's token for the room's voice. */
	const roomVoice: Route = async (request) => {
		const guest = await guestOf(request);
		const id = new URL(request.url).pathname.split('/')[3];
		return json(await roomServer().voiceGrant(guest.guestId, id));
	};

	/** A guest may make a few invites at once, then one every ten seconds. */
	function mayMakeInvite(guest: GuestRecord): void {
		const key = `guest:${guest.guestId}`;
		if (!limiters.newInvite.allow(key)) throw tooMany(limiters.newInvite.retryAfter(key));
	}

	/** The parts of a room route's path: the room's id, and an invite's id when there is one. */
	function roomPath(request: Request): { room: string; invite: string } {
		const parts = new URL(request.url).pathname.split('/');
		return { room: parts[3], invite: parts[5] ?? '' };
	}

	/** A member makes another link into the room: expiring, counted or one-time, with a spoken code if asked. */
	const createInvite: Route = async (request) => {
		const asked = await body(request, CreateInviteRequest);
		const guest = await guestOf(request);
		const server = roomServer();
		mayMakeInvite(guest);
		return json(await server.invite(guest.guestId, roomPath(request).room, asked), 201);
	};

	/** The host replaces every link of the room with a new one. */
	const rotateInvites: Route = async (request) => {
		// The body may be left out: a new link without a spoken code.
		const text = await request.text();
		let spoken = false;
		if (text) {
			try {
				spoken = parseJson(RotateInvitesRequest, text).spoken;
			} catch (error) {
				if (!(error instanceof Invalid)) throw error;
				throw new HttpError(400, `Invalid request: ${describe(error.issues[0])}`);
			}
		}
		const guest = await guestOf(request);
		const server = roomServer();
		mayMakeInvite(guest);
		return json(await server.rotate(guest.guestId, roomPath(request).room, spoken));
	};

	/** The host revokes one link of the room. */
	const revokeInvite: Route = async (request) => {
		const guest = await guestOf(request);
		const { room, invite } = roomPath(request);
		await roomServer().revokeInvite(guest.guestId, room, invite);
		return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
	};

	const routes: Entry[] = [
		{ pattern: /^\/api\/config$/, methods: { GET: config } },
		{ pattern: /^\/api\/session$/, methods: { POST: session } },
		{ pattern: /^\/api\/guest$/, methods: { PATCH: renameGuest, DELETE: burnGuest } },
		{ pattern: /^\/api\/rooms$/, methods: { POST: createRoom } },
		{ pattern: /^\/api\/rooms\/quick$/, methods: { POST: quickRoom } },
		{ pattern: /^\/api\/rooms\/[A-Za-z0-9_-]{1,64}\/voice$/, methods: { POST: roomVoice } },
		{ pattern: /^\/api\/rooms\/[A-Za-z0-9_-]{1,64}\/invites$/, methods: { POST: createInvite } },
		{
			pattern: /^\/api\/rooms\/[A-Za-z0-9_-]{1,64}\/invites\/rotate$/,
			methods: { POST: rotateInvites }
		},
		{
			pattern: /^\/api\/rooms\/[A-Za-z0-9_-]{1,64}\/invites\/[A-Za-z0-9_-]{1,64}$/,
			methods: { DELETE: revokeInvite }
		}
	];

	return async function handle(request, info) {
		const path = new URL(request.url).pathname;
		try {
			const unsafe = !SAFE_METHODS.has(request.method);
			if (
				unsafe &&
				!originAllowed(request.headers.get('origin'), request.headers.get('host'), origins)
			) {
				throw new HttpError(403, OTHER_SITE_MESSAGE);
			}
			if (unsafe) {
				const refused = overLimit(request, info);
				if (refused) throw refused;
			}
			for (const { pattern, methods } of routes) {
				if (!pattern.test(path)) continue;
				const route = methods[request.method];
				if (!route) {
					throw new HttpError(405, 'Method Not Allowed', {
						allow: Object.keys(methods).join(', ')
					});
				}
				return await route(request, info);
			}
			throw new HttpError(404, 'Not Found');
		} catch (error) {
			if (error instanceof HttpError) return errorResponse(error);
			throw error;
		}
	};
}
