// The owner's counts (P6.2): asks the live web server, through its admin socket
// (server/admin.ts), what it and the voice service have seen, and prints them as
// JSON. Numbers alone: no room, invite, callsign, address or guest is in them.
//
// `pnpm build` bundles it as build/counts.js, which plain Node runs from a release
// with no node_modules. On ubuntu-vm, as root (the socket is the web service's own):
//
//   /opt/node-26/bin/node /srv/hollerkey.com/current/build/counts.js
//
// HOLLERKEY_ADMIN_SOCKET names another socket. deploy/update.sh runs it after
// every deploy. Exits 1 when the server does not answer.

import { request } from 'node:http';

export const ADMIN_SOCKET = '/run/hollerkey-web/admin.sock';

/** GET `path` on the admin socket at `socket`: its status and parsed body. */
export function ask(socket: string, path: string): Promise<{ status: number; body: unknown }> {
	return new Promise((resolve, reject) => {
		const call = request({ socketPath: socket, path, method: 'GET' }, (response) => {
			let text = '';
			response.setEncoding('utf8');
			response.on('data', (chunk: string) => (text += chunk));
			response.on('end', () => {
				try {
					resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) });
				} catch (error) {
					reject(error instanceof Error ? error : new Error(String(error)));
				}
			});
		});
		call.setTimeout(5000, () => call.destroy(new Error('the server did not answer in time')));
		call.on('error', reject);
		call.end();
	});
}

async function main(): Promise<number> {
	const socket = process.env.HOLLERKEY_ADMIN_SOCKET || ADMIN_SOCKET;
	try {
		const { status, body } = await ask(socket, '/counts');
		if (status !== 200) {
			console.error(`The server answered ${status}: ${JSON.stringify(body)}`);
			return 1;
		}
		console.log(JSON.stringify(body, null, 2));
		return 0;
	} catch (error) {
		const { code, message } = error as { code?: string; message?: string };
		console.error(`No answer on ${socket}: ${code ?? message ?? 'unknown'}`);
		return 1;
	}
}

if (import.meta.main) process.exitCode = await main();
