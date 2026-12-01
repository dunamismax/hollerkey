// The owner's way into the live server (P6.2, from RiverMind P6A.18 and a262910):
// plain HTTP on a Unix socket, which `node build/counts.js` speaks to on ubuntu-vm.
//
// The running rooms live in this process's memory, so the owner's command must
// reach it, and no guest may. A Unix socket does both without a secret: nothing on
// the network can connect to it, Caddy never routes to it, and the file is the
// server's own (0600, under the unit's RuntimeDirectory), which only root and the
// server's user may open. A release candidate never opens one (server/index.ts).
//
//   GET /counts   the owner's counts (`SiteCounts`): numbers, never who

import { chmodSync, existsSync, lstatSync, unlinkSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { SiteCounts } from '../src/lib/server/api/counts.ts';

/** What the admin socket counts with: the runtime's `counts`. */
export type AdminCounts = () => Promise<SiteCounts>;

function send(response: ServerResponse, status: number, body: unknown): void {
	const text = JSON.stringify(body);
	response.writeHead(status, {
		'content-type': 'application/json',
		'content-length': Buffer.byteLength(text)
	});
	response.end(text);
}

/** The owner's HTTP handler over `counts`. */
export function adminHandler(counts: AdminCounts) {
	return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
		// Nothing here takes a body: a request that sends one is not the owner's command.
		request.resume();
		const path = new URL(request.url ?? '/', 'http://admin').pathname;
		try {
			if (path === '/counts') {
				if (request.method !== 'GET') return send(response, 405, { detail: 'Use GET.' });
				return send(response, 200, await counts());
			}
			send(response, 404, { detail: 'Not found.' });
		} catch (error) {
			// The error's name and code alone: a message can carry a connection string.
			const { name, code } = (error ?? {}) as { name?: string; code?: string };
			console.error(`The owner's request failed (${name ?? 'Error'} ${code ?? 'no code'})`);
			send(response, 500, { detail: 'The request failed; the server log says why.' });
		}
	};
}

export function createAdmin(counts: AdminCounts): Server {
	const handler = adminHandler(counts);
	return createServer((request, response) => void handler(request, response));
}

/**
 * Listen on the socket at `path`, readable and writable by this process's user alone
 * (root may open it anyway). A socket file left by a server that stopped is removed
 * first; anything else at the path is left alone and the listen fails.
 */
export async function listenAdmin(server: Server, path: string): Promise<void> {
	if (existsSync(path) && lstatSync(path).isSocket()) unlinkSync(path);
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(path, () => {
			server.off('error', reject);
			resolve();
		});
	});
	chmodSync(path, 0o600);
}
