/**
 * Protocol v1 over one WebSocket (P0.3). It knows nothing of the `ws` package:
 * the Node server (`web/server/app.ts`) hands it a {@link Transport} and the
 * frames that arrive, and Vitest drives it the same way.
 *
 * Every socket opens with a `hello`. The session cookie sent with the
 * handshake says who the guest is, and the answer is a `welcome`. Messages are
 * handled one at a time, in the order they arrive; a refused one is answered
 * with an `error` message and changes nothing.
 *
 * Every message after the hello goes to the {@link RoomHandler}, the room
 * server (`room/rooms.ts`, P2.1). Without one nothing but the hello is
 * served, and any other message is a `bad_request`.
 */
import type * as p from '../../protocol-v1.ts';
import { originAllowed, publicRef, COOKIE_NAME } from './auth.ts';
import { parseCookies } from './api.ts';
import { clientKind } from './clients.ts';
import { clientAddress } from '../network.ts';
import { RequestError } from './errors.ts';
import type { GuestRecord } from './guests.ts';
import { HelloMessage } from './protocol.ts';
import type { Attached, Site } from './site.ts';
import { Invalid, parseJson, strictJson } from './validate.ts';

export const NO_SESSION_MESSAGE = 'Your session has ended. Reload the page to start a new one.';
export const HELLO_FIRST_MESSAGE = 'Send a hello message first.';
export const UPDATE_MESSAGE = 'HollerKey was updated. Reload the page to carry on.';
export const TOO_MANY_SOCKETS_MESSAGE = 'Too many connections are open: close another tab first.';
/** How long a new socket may take to say hello. */
export const HELLO_SECONDS = 30;
/** Close code for a socket refused for what it sent or who it is. */
export const CLOSE_POLICY = 1008;
/** Close code after the server failed while handling a message. */
export const CLOSE_INTERNAL = 1011;

/** The server's end of one socket: text out, and a way to close it. */
export interface Transport {
	/** Send a text frame; `sent` is called once it has left, or failed to. */
	send(text: string, sent: () => void): void;
	close(code: number): void;
}

/** What the server knows about a handshake. */
export interface Handshake {
	/** The `Cookie` header. */
	cookie: string | null | undefined;
	/** The socket's remote address, before any `X-Forwarded-For`. */
	peer: string | null | undefined;
	forwardedFor: string | null | undefined;
	/** The `HollerKey-Client` header, which the app sends and a page does not. */
	client?: string | null;
}

/** One open socket, as the Node server feeds it. */
export interface SocketSession {
	/** A text frame arrived. */
	receive(text: string): void;
	/** The client went away, or the socket was closed. */
	closed(): void;
	/** Resolves once everything received so far has been handled (for tests). */
	idle(): Promise<void>;
}

export interface SocketServer {
	/** Whether a handshake from a page on `origin` may open a socket to `host`. */
	allowed(origin: string | null | undefined, host: string | null | undefined): boolean;
	open(transport: Transport, handshake: Handshake): SocketSession;
}

/** A guest's socket after its hello, as rooms see it. */
export interface Connection extends Attached {
	readonly guest: GuestRecord;
	/** The network the socket came from, as the key its limits are kept under: a keyed hash, never the address. */
	readonly network: string;
}

/**
 * What handles the messages after the hello: the room server (P2.1).
 * `handle` throws a {@link RequestError} to refuse a message.
 */
export interface RoomHandler {
	handle(connection: Connection, message: Record<string, unknown>): Promise<void>;
	/** The socket closed: let go of everything it held. */
	closed(connection: Connection): Promise<void>;
}

export interface SocketOptions {
	allowedOrigins?: Iterable<string>;
	helloSeconds?: number;
	rooms?: RoomHandler | null;
}

function error(code: p.ErrorCode, message: string): p.ErrorMessage {
	return { type: 'error', code, message };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** The JSON object with a `type` a frame holds, or null. */
function envelope(text: string): Record<string, unknown> | null {
	try {
		const value = strictJson(text);
		return isObject(value) && typeof value.type === 'string' ? value : null;
	} catch {
		return null;
	}
}

export function createSocketServer(site: Site, options: SocketOptions = {}): SocketServer {
	const origins = new Set([...(options.allowedOrigins ?? [])].map((o) => o.replace(/\/+$/, '')));
	const helloSeconds = options.helloSeconds ?? HELLO_SECONDS;
	const rooms = options.rooms ?? null;

	function open(transport: Transport, handshake: Handshake): SocketSession {
		const send = (message: p.ServerMessage) => transport.send(JSON.stringify(message), () => {});
		let connection: Connection | null = null;
		let over = false;
		let greeted = false;
		let strikes = 0;
		const bucket = site.limiters.socket();
		// Everything is handled in arrival order, one message at a time.
		let chain: Promise<void> = Promise.resolve();
		const queue = (work: () => Promise<void> | void) => {
			chain = chain.then(work).catch((failure: unknown) => {
				// Never the frame or the guest: only that it failed, and how.
				console.error('A socket failed while handling a message:', failure);
				refuse(null, CLOSE_INTERNAL);
			});
		};

		/** Say why, if there is something to say, and close the socket. */
		function refuse(message: p.ErrorMessage | null, code = CLOSE_POLICY): void {
			if (over) return;
			over = true;
			clearTimeout(helloTimer);
			if (message !== null) send(message);
			transport.close(code);
		}

		const helloTimer = setTimeout(
			() => queue(() => refuse(error('bad_request', HELLO_FIRST_MESSAGE))),
			helloSeconds * 1000
		);
		helloTimer.unref?.();

		async function hello(text: string): Promise<void> {
			clearTimeout(helloTimer);
			try {
				parseJson(HelloMessage, text);
			} catch (failure) {
				if (!(failure instanceof Invalid)) throw failure;
				// A hello of another protocol version comes from a page or an app
				// older or newer than this server.
				const said = envelope(text);
				refuse(
					said?.type === 'hello' && 'protocol' in said
						? error('bad_request', UPDATE_MESSAGE)
						: error('bad_request', HELLO_FIRST_MESSAGE)
				);
				return;
			}
			const session = await site.sessionGuest(parseCookies(handshake.cookie).get(COOKIE_NAME));
			if (over) return;
			if (session === null) {
				refuse(error('unauthorized', NO_SESSION_MESSAGE));
				return;
			}
			const guest = session.guest;
			if (site.sockets(guest.guestId) >= site.limiters.limits.socketsPerGuest) {
				refuse(error('rate_limited', TOO_MANY_SOCKETS_MESSAGE));
				return;
			}
			site.counts.add('socket', clientKind(handshake.client));
			const opened: Connection = {
				guest,
				network: site.network(clientAddress(handshake.peer, handshake.forwardedFor)),
				send,
				end: (message, code) => refuse(message, code)
			};
			connection = opened;
			site.attach(guest.guestId, opened);
			send({
				type: 'welcome',
				protocol: 1,
				ref: publicRef(guest.guestId),
				callsign: guest.callsign
			});
		}

		async function message(connection: Connection, text: string): Promise<void> {
			if (!bucket.allow('messages')) {
				strikes += 1;
				if (strikes >= site.limiters.limits.socketStrikes) {
					refuse(error('rate_limited', 'Too many messages: reload the page to carry on.'));
					return;
				}
				connection.send(error('rate_limited', 'Too many messages: slow down.'));
				return;
			}
			strikes = 0;
			const request = envelope(text);
			if (request === null) {
				connection.send(error('bad_request', 'Messages are JSON objects with a type.'));
				return;
			}
			if (rooms === null) {
				connection.send(error('bad_request', 'That message is not served here.'));
				return;
			}
			try {
				await rooms.handle(connection, request);
			} catch (failure) {
				if (!(failure instanceof RequestError)) throw failure;
				connection.send(error(failure.code, failure.message));
			}
		}

		return {
			receive(text) {
				queue(async () => {
					if (over) return;
					if (!greeted) {
						greeted = true;
						await hello(text);
					} else if (connection !== null) {
						await message(connection, text);
					}
				});
			},
			closed() {
				queue(async () => {
					over = true;
					clearTimeout(helloTimer);
					if (connection === null) return;
					site.detach(connection.guest.guestId, connection);
					await rooms?.closed(connection);
				});
			},
			idle: () => chain
		};
	}

	return {
		allowed: (origin, host) => originAllowed(origin ?? null, host ?? null, origins),
		open
	};
}
