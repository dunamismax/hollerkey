// The HollerKey web server: SvelteKit's Node handler and the /ws WebSocket on
// one HTTP server. This is the Phase 0 scaffold: pages, assets, the site's
// headers and /healthz. The HTTP API (/api/*), the room protocol on /ws, the
// site association file and /voice-files.json join it with the room server
// (P0.3); until then /ws accepts a socket and closes it.
//
// /healthz answers {"status":"ok","revision":"<commit>"} (docs/web-platform.md
// in ubuntu-vm-backup): `revision` is the release's REVISION, and each of
// `checks` adds a field that is "ok" or "error", such as `database`. Any
// error, or a server shutting down, answers 503.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';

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
}

/** The largest text frame a client may send on /ws (AGENTS.md, section 11). */
export const MAX_FRAME_BYTES = 64 * 1024;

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

export function createApp({
	handler,
	shutdownTimeoutMs = 10_000,
	revision = null,
	checks = {}
}: Options): App {
	const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
	let closing = false;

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
		sockets.handleUpgrade(req, socket, head, (ws) => {
			ws.close(TRY_AGAIN_LATER, 'Rooms are not served here yet.');
		});
	});

	async function close(): Promise<void> {
		if (closing) return;
		closing = true;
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
