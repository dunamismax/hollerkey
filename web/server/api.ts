// Serving protocol v1's HTTP API (src/lib/server/api) from the Node server,
// ahead of SvelteKit's handler (P0.3). SvelteKit 3's CSRF check, which cannot
// be turned off, refuses unsafe requests whose Origin is not the site's own:
// requests from non-browser clients such as the iPhone and iPad app, which
// send no Origin, and from a loopback dev page calling a loopback server. The
// API makes its own origin checks (auth.originAllowed), so /api/* never
// reaches SvelteKit.

import type { IncomingMessage, ServerResponse } from 'node:http';

/** The fetch-style handler of src/lib/server/api/api.ts. */
export type ApiHandler = (request: Request, info: { peer: string | null }) => Promise<Response>;

/** Bodies larger than this are refused (AGENTS.md, section 11); Caddy allows as much in front. */
export const MAX_BODY_BYTES = 16 * 1024;

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
	if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) return null;
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += (chunk as Buffer).length;
		if (size > MAX_BODY_BYTES) return null;
		chunks.push(chunk as Buffer);
	}
	return Buffer.concat(chunks);
}

/**
 * The request as the API sees it. Its URL takes the scheme from `origin`
 * (adapter-node's ORIGIN, https behind Caddy) and otherwise is plain http;
 * the Host header stays as sent, for the API's loopback and origin checks.
 */
function toRequest(req: IncomingMessage, body: Buffer, origin: URL | null): Request {
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers)) {
		if (value === undefined) continue;
		for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one);
	}
	const host = req.headers.host ?? origin?.host ?? 'localhost';
	const scheme = origin?.protocol ?? 'http:';
	const method = req.method ?? 'GET';
	return new Request(`${scheme}//${host}${req.url ?? '/'}`, {
		method,
		headers,
		body: method === 'GET' || method === 'HEAD' || !body.length ? null : new Uint8Array(body)
	});
}

/** Answer one /api/* request with `api`. */
export async function serveApi(
	api: ApiHandler,
	req: IncomingMessage,
	res: ServerResponse,
	origin: URL | null = null
): Promise<void> {
	try {
		const body = await readBody(req);
		if (body === null) {
			res.writeHead(413, {
				'content-type': 'application/json',
				'cache-control': 'no-store',
				connection: 'close'
			});
			res.end(JSON.stringify({ detail: 'Request body too large.' }));
			return;
		}
		const response = await api(toRequest(req, body, origin), {
			peer: req.socket.remoteAddress ?? null
		});
		const headers: Record<string, string | string[]> = {};
		response.headers.forEach((value, name) => {
			if (name !== 'set-cookie') headers[name] = value;
		});
		const cookies = response.headers.getSetCookie();
		if (cookies.length) headers['set-cookie'] = cookies;
		const payload = Buffer.from(await response.arrayBuffer());
		// A 204 has no body, and so no length.
		if (response.status !== 204) headers['content-length'] = String(payload.length);
		res.writeHead(response.status, headers);
		res.end(req.method === 'HEAD' ? undefined : payload);
	} catch (error) {
		// The kind of failure alone: an error's message can carry a database address.
		const code = (error as { code?: unknown } | null)?.code;
		const name = error instanceof Error ? error.name : 'unknown';
		console.error(`An API request failed: ${name}${typeof code === 'string' ? ` (${code})` : ''}`);
		if (!res.headersSent) {
			res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' });
			res.end(JSON.stringify({ detail: 'Internal Server Error' }));
		} else {
			res.destroy();
		}
	}
}
