// The HollerKey web server: SvelteKit's Node handler and the /ws WebSocket on
// one HTTP server. /api/* is answered by the HTTP API (api.ts) ahead of
// SvelteKit, and /ws by the room protocol's sockets (`sockets`), both from
// src/lib/server/api (P0.3). Without them, as a release candidate runs,
// /api/* goes to the handler and /ws accepts a socket and closes it.
//
// /healthz answers {"status":"ok","revision":"<commit>","database":"ok"}
// (docs/web-platform.md in ubuntu-vm-backup): `revision` is the release's
// REVISION, and each of `checks` adds a field that is "ok" or "error". Any
// error, or a server shutting down, answers 503.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { serveApi, type ApiHandler } from './api.ts';

export type Handler = (req: IncomingMessage, res: ServerResponse, next?: () => void) => void;

/** A /healthz check: resolves true when healthy. A rejection counts as unhealthy. */
export type HealthCheck = () => Promise<boolean>;

export interface Options {
	/** SvelteKit's request handler, from the build's handler.js. */
	handler: Handler;
	/** How long a shutdown waits for open requests before closing them, in milliseconds. */
	shutdownTimeoutMs?: number;
	/** The release's commit, from its REVISION file; null when not run from a release. */
	revision?: string | null;
	/** /healthz's checks by name, such as `database`. */
	checks?: Record<string, HealthCheck>;
	/** Protocol v1's HTTP API, for /api/*. */
	api?: ApiHandler | null;
	/** The site's public origin (adapter-node's ORIGIN), whose scheme the API sees. */
	origin?: URL | null;
	/** Protocol v1's sockets (src/lib/server/api/socket.ts), for /ws. */
	sockets?: SocketServer | null;
	/**
	 * The release's /voice-files.json (scripts/voice-files.js, P1.4): the SHA-256 of
	 * every file its pages run. Written after the client is built, so the adapter's
	 * own list of static files does not hold it.
	 */
	voiceFiles?: string | null;
	/**
	 * The iPhone and iPad app's ids (`<team>.com.hollerkey.app`), for the site
	 * association file that makes invite links open the app where it is installed
	 * (D-5). None until the app has a team (Q-3), and then no file is served.
	 */
	appIds?: readonly string[];
	/**
	 * How often /ws pings each socket, in milliseconds. A socket that has not
	 * answered the last ping by the next is ended, which lets go of everything it
	 * held: a phone that lost its signal without closing does not hold a floor.
	 */
	pingMs?: number;
}

/** How often /ws pings (AGENTS.md, section 8). */
export const PING_MS = 15_000;

/** One open socket, fed the frames that arrive. */
export interface SocketSession {
	receive(text: string): void;
	closed(): void;
}

/** The room server's end of /ws, as src/lib/server/api/socket.ts provides it. */
export interface SocketServer {
	allowed(origin: string | undefined, host: string | undefined): boolean;
	open(
		transport: { send(text: string, sent: () => void): void; close(code: number): void },
		handshake: {
			cookie: string | undefined;
			peer: string | undefined;
			forwardedFor: string | undefined;
			client?: string | undefined;
		}
	): SocketSession;
}

/** The largest text frame a client may send on /ws (AGENTS.md, section 11). */
export const MAX_FRAME_BYTES = 64 * 1024;
/** Close code for a frame the server cannot take (a binary one). */
export const UNSUPPORTED_DATA = 1003;

/**
 * Headers every page and asset carries. The page may ask for the microphone,
 * and never the camera or the location.
 */
export const SECURITY_HEADERS: Record<string, string> = {
	'x-content-type-options': 'nosniff',
	'x-frame-options': 'DENY',
	'referrer-policy': 'strict-origin-when-cross-origin',
	'permissions-policy': 'camera=(), microphone=(self), geolocation=()'
};

/** Close code for a socket the server is not ready to serve (RFC 6455 "try again later"). */
export const TRY_AGAIN_LATER = 1013;
/** Close code for sockets cut by a restart or deploy ("service restart"). */
export const SERVICE_RESTART = 1012;

export interface App {
	server: Server;
	/** Stop taking requests and sockets, let open requests finish, then close everything. */
	close(): Promise<void>;
}

function pathOf(req: IncomingMessage): string {
	const url = req.url ?? '/';
	const end = url.search(/[?#]/);
	return end === -1 ? url : url.slice(0, end);
}

/** Where the release publishes the hashes of the files its pages run (P1.4). */
export const VOICE_FILES_PATH = '/voice-files.json';

/** Where iOS asks a site which of its links an app opens (Apple's universal links). */
export const APP_SITE_ASSOCIATION_PATH = '/.well-known/apple-app-site-association';

/** The id an app id must look like: a ten-character team, then the bundle id. */
const APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/;

/**
 * The site association file (D-5): the app opens a room's invite link (`/r/<code>`)
 * and nothing else, so every other link stays the site's. A link's `#k=` fragment
 * is never sent to a server, and iOS hands it to the app with the rest of the URL.
 */
export function appSiteAssociation(appIds: readonly string[]): string {
	for (const id of appIds) {
		if (!APP_ID.test(id)) throw new RangeError(`not an app id: ${id}`);
	}
	return (
		JSON.stringify({
			applinks: {
				details: [
					{
						appIDs: [...appIds],
						components: [{ '/': '/r/*', comment: 'A room’s invite link' }]
					}
				]
			}
		}) + '\n'
	);
}

/** The app ids `HOLLERKEY_APPLE_APP_IDS` names, separated by commas. */
export function appIdsFrom(text: string | undefined): string[] {
	return (text ?? '')
		.split(',')
		.map((id) => id.trim())
		.filter((id) => id !== '');
}

/** Paths the HTTP API answers. */
export function isApiPath(path: string): boolean {
	return path === '/api' || path.startsWith('/api/');
}

export function createApp({
	handler,
	shutdownTimeoutMs = 10_000,
	revision = null,
	checks = {},
	api = null,
	origin = null,
	sockets: rooms = null,
	voiceFiles = null,
	appIds = [],
	pingMs = PING_MS
}: Options): App {
	const association = appIds.length ? appSiteAssociation(appIds) : null;
	const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
	let closing = false;
	// Sockets that answered the last ping (or opened since). Browsers and the app's
	// URLSession answer pings by themselves; a socket whose other end has gone does not.
	const alive = new WeakSet<WebSocket>();
	const heartbeat = setInterval(() => {
		for (const ws of sockets.clients) {
			if (!alive.has(ws)) {
				ws.terminate();
				continue;
			}
			alive.delete(ws);
			ws.ping();
		}
	}, pingMs);
	heartbeat.unref();

	/** Answer a GET or HEAD with a JSON file the server holds as text. */
	function sendJson(req: IncomingMessage, res: ServerResponse, text: string, cache: string): void {
		res.writeHead(200, {
			'content-type': 'application/json',
			'cache-control': cache,
			'content-length': Buffer.byteLength(text)
		});
		res.end(req.method === 'HEAD' ? undefined : text);
	}

	async function health(res: ServerResponse): Promise<void> {
		const body: Record<string, string | null> = { status: 'ok', revision };
		let healthy = !closing;
		if (closing) {
			body.status = 'stopping';
		} else {
			for (const [name, check] of Object.entries(checks)) {
				const ok = await check().catch(() => false);
				body[name] = ok ? 'ok' : 'error';
				if (!ok) healthy = false;
			}
			if (!healthy) body.status = 'error';
		}
		res.writeHead(healthy ? 200 : 503, {
			'content-type': 'application/json',
			'cache-control': 'no-store'
		});
		res.end(JSON.stringify(body) + '\n');
	}

	const server = createServer((req, res) => {
		const path = pathOf(req);
		if (closing) res.setHeader('connection', 'close');
		if (path === '/healthz') {
			void health(res);
			return;
		}
		for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
		if (api && isApiPath(path)) {
			void serveApi(api, req, res, origin);
			return;
		}
		const reading = req.method === 'GET' || req.method === 'HEAD';
		if (path === VOICE_FILES_PATH && voiceFiles !== null && reading) {
			sendJson(req, res, voiceFiles, 'no-cache');
			return;
		}
		// Served as JSON with no redirect, as iOS requires; iOS fetches it through Apple's
		// content network, which caches it for itself.
		if (path === APP_SITE_ASSOCIATION_PATH && association !== null && reading) {
			sendJson(req, res, association, 'max-age=3600');
			return;
		}
		// Hashed assets are cached for a year by the handler; everything else revalidates,
		// so a deploy reaches browsers on their next load.
		if (!path.startsWith('/_app/immutable/')) res.setHeader('cache-control', 'no-cache');
		handler(req, res);
	});

	server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
		if (closing || pathOf(req) !== '/ws') {
			socket.destroy();
			return;
		}
		if (rooms === null) {
			sockets.handleUpgrade(req, socket, head, (ws) => {
				ws.close(TRY_AGAIN_LATER, 'Rooms are not served here.');
			});
			return;
		}
		// Browsers always send Origin on a handshake; refusing before accepting answers 403.
		if (!rooms.allowed(req.headers.origin, req.headers.host)) {
			socket.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n');
			return;
		}
		sockets.handleUpgrade(req, socket, head, (ws) => {
			alive.add(ws);
			ws.on('pong', () => alive.add(ws));
			const forwardedFor = req.headers['x-forwarded-for'];
			const session = rooms.open(
				{
					send: (text, sent) => ws.send(text, () => sent()),
					close: (code) => ws.close(code)
				},
				{
					cookie: req.headers.cookie,
					peer: req.socket.remoteAddress,
					forwardedFor: Array.isArray(forwardedFor) ? forwardedFor.join(', ') : forwardedFor,
					client: [req.headers['hollerkey-client']].flat()[0]
				}
			);
			ws.on('message', (data, isBinary) => {
				if (isBinary) ws.close(UNSUPPORTED_DATA);
				else session.receive(data.toString());
			});
			ws.on('close', () => {
				// During a web-only restart (1012 SERVICE_RESTART), do not drop rooms
				// or push empty /members lists to hollerkey-voice: live calls stay up
				// on the separate voice service without interruption (D-8, P6.4).
				if (!closing) session.closed();
			});
			// A frame over the limit or a broken connection: ws closes the socket itself.
			ws.on('error', () => {});
		});
	});

	async function close(): Promise<void> {
		if (closing) return;
		closing = true;
		clearInterval(heartbeat);
		const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
		server.closeIdleConnections();
		for (const ws of sockets.clients) ws.close(SERVICE_RESTART, 'The server is restarting.');
		const timer = setTimeout(() => {
			server.closeAllConnections();
			for (const ws of sockets.clients) ws.terminate();
		}, shutdownTimeoutMs);
		timer.unref();
		await stopped;
		clearTimeout(timer);
		await new Promise<void>((resolve) => sockets.close(() => resolve()));
	}

	return { server, close };
}
