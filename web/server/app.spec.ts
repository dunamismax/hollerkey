import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type * as p from '../src/lib/protocol-v1.ts';
import { createRuntime, type Runtime } from '../src/lib/server/api/runtime.ts';
import { MAX_BODY_BYTES } from './api.ts';
import {
	appIdsFrom,
	appSiteAssociation,
	createApp,
	MAX_FRAME_BYTES,
	TRY_AGAIN_LATER,
	UNSUPPORTED_DATA,
	type App,
	type Handler
} from './app.ts';

const running: (() => Promise<void>)[] = [];

afterEach(async () => {
	while (running.length) await running.pop()!();
});

async function listen(server: Server): Promise<string> {
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	return `127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A stand-in for SvelteKit's handler that names the path it was given. */
const pages: Handler = (req, res) => {
	res.setHeader('content-type', 'text/plain');
	res.end(`page ${req.url}`);
};

async function start(
	extra: Partial<Parameters<typeof createApp>[0]> = {}
): Promise<{ app: App; host: string }> {
	const app = createApp({
		handler: pages,
		shutdownTimeoutMs: 500,
		...extra
	});
	const host = await listen(app.server);
	running.push(() => app.close());
	return { app, host };
}

function closed(ws: WebSocket): Promise<number> {
	return new Promise((resolve) => ws.once('close', (code) => resolve(code)));
}

describe('the web server', () => {
	it('answers /healthz with the revision and each check', async () => {
		const { host } = await start();
		const response = await fetch(`http://${host}/healthz`);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: 'ok', revision: null });
		expect(response.headers.get('cache-control')).toBe('no-store');

		const revision = 'a'.repeat(40);
		let database = true;
		const checked = await start({ revision, checks: { database: async () => database } });
		const ok = await fetch(`http://${checked.host}/healthz`);
		expect(ok.status).toBe(200);
		expect(await ok.json()).toEqual({ status: 'ok', revision, database: 'ok' });
		database = false;
		const down = await fetch(`http://${checked.host}/healthz`);
		expect(down.status).toBe(503);
		expect(await down.json()).toEqual({ status: 'error', revision, database: 'error' });
		const failing = await start({
			checks: { database: () => Promise.reject(new Error('no connection')) }
		});
		expect((await fetch(`http://${failing.host}/healthz`)).status).toBe(503);
	});

	it('serves pages through the handler with the site headers', async () => {
		const { host } = await start();
		const page = await fetch(`http://${host}/security?x=1`);
		expect(await page.text()).toBe('page /security?x=1');
		expect(page.headers.get('x-frame-options')).toBe('DENY');
		expect(page.headers.get('x-content-type-options')).toBe('nosniff');
		expect(page.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
		// A page may ask for the microphone; nothing may ask for the camera or the location.
		expect(page.headers.get('permissions-policy')).toBe(
			'camera=(), microphone=(self), geolocation=()'
		);
		expect(page.headers.get('cache-control')).toBe('no-cache');
		const asset = await fetch(`http://${host}/_app/immutable/entry/start.js`);
		expect(asset.headers.get('cache-control')).toBeNull();
	});

	it('turns /ws sockets away where rooms are not served, as on a release candidate', async () => {
		const { host } = await start();
		const ws = new WebSocket(`ws://${host}/ws`);
		expect(await closed(ws)).toBe(TRY_AGAIN_LATER);
	});

	it('refuses upgrades on other paths', async () => {
		const { host } = await start();
		for (const path of ['/elsewhere', '/voice']) {
			const ws = new WebSocket(`ws://${host}${path}`);
			await expect(new Promise((resolve) => ws.once('error', resolve))).resolves.toBeInstanceOf(
				Error
			);
		}
	});
});

/** The server as it runs: the API and the sockets of a runtime in memory. */
async function serving(
	extra: Partial<Parameters<typeof createApp>[0]> = {}
): Promise<{ app: App; host: string; runtime: Runtime }> {
	const runtime = createRuntime({ HOLLERKEY_SECRET: 'a secret for the server tests' });
	const started = await start({ api: runtime.api, sockets: runtime.sockets, ...extra });
	return { ...started, runtime };
}

/** A new guest's session cookie, as `name=value`. */
async function sessionOf(host: string): Promise<{ cookie: string; guest: p.SessionResponse }> {
	const response = await fetch(`http://${host}/api/session`, { method: 'POST' });
	expect(response.status).toBe(200);
	return {
		cookie: response.headers.getSetCookie()[0].split(';')[0],
		guest: (await response.json()) as p.SessionResponse
	};
}

/** The messages a socket receives, and a wait for the next. */
function inbox(ws: WebSocket): { next(): Promise<p.ServerMessage> } {
	const queue: p.ServerMessage[] = [];
	const waiting: ((message: p.ServerMessage) => void)[] = [];
	ws.on('message', (data) => {
		const message = JSON.parse(String(data)) as p.ServerMessage;
		const taker = waiting.shift();
		if (taker) taker(message);
		else queue.push(message);
	});
	return {
		next: () =>
			queue.length
				? Promise.resolve(queue.shift()!)
				: new Promise((resolve) => waiting.push(resolve))
	};
}

async function opened(ws: WebSocket): Promise<void> {
	await new Promise((resolve, reject) => {
		ws.once('open', resolve);
		ws.once('error', reject);
	});
}

describe('the HTTP API on the server', () => {
	it('answers /api/* itself, with the site headers, and never through the pages', async () => {
		const { host } = await serving();
		const config = await fetch(`http://${host}/api/config`);
		expect(config.status).toBe(200);
		expect(await config.json()).toMatchObject({ protocol: 1 });
		expect(config.headers.get('cache-control')).toBe('no-store');
		expect(config.headers.get('x-content-type-options')).toBe('nosniff');
		expect(config.headers.get('x-frame-options')).toBe('DENY');
		// An unknown API path is the API's 404, not a page.
		const missing = await fetch(`http://${host}/api/nothing`);
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ detail: 'Not Found' });
		// A path that only starts like the API's is a page's.
		expect(await (await fetch(`http://${host}/apiary`)).text()).toBe('page /apiary');
	});

	it('serves a client with no Origin, and refuses another site’s page', async () => {
		const { host } = await serving();
		const { cookie, guest } = await sessionOf(host);
		expect(cookie).toMatch(/^hk_session=s1\.g_/);
		const again = await fetch(`http://${host}/api/session`, {
			method: 'POST',
			headers: { cookie, origin: `http://${host}` }
		});
		expect(await again.json()).toEqual({ ...guest, created: false });
		const foreign = await fetch(`http://${host}/api/guest`, {
			method: 'DELETE',
			headers: { cookie, origin: 'https://example.com' }
		});
		expect(foreign.status).toBe(403);
		const burned = await fetch(`http://${host}/api/guest`, {
			method: 'DELETE',
			headers: { cookie }
		});
		expect(burned.status).toBe(204);
		expect(burned.headers.getSetCookie()[0]).toMatch(/^hk_session=; .*Max-Age=0/);
		expect(await burned.text()).toBe('');
	});

	it('gives the API the scheme of the site’s origin, so cookies are Secure behind Caddy', async () => {
		const { host } = await serving({ origin: new URL('https://hollerkey.com') });
		const response = await fetch(`http://${host}/api/session`, {
			method: 'POST',
			headers: { host: 'hollerkey.com' }
		});
		expect(response.headers.getSetCookie()[0]).toContain('; Secure');
		const local = await serving();
		const plain = await fetch(`http://${local.host}/api/session`, { method: 'POST' });
		expect(plain.headers.getSetCookie()[0]).not.toContain('Secure');
	});

	it('refuses a body over 16 KiB', async () => {
		const { host } = await serving();
		const { cookie } = await sessionOf(host);
		const response = await fetch(`http://${host}/api/guest`, {
			method: 'PATCH',
			headers: { cookie, 'content-type': 'application/json' },
			body: JSON.stringify({ callsign: 'x'.repeat(MAX_BODY_BYTES) })
		});
		expect(response.status).toBe(413);
		expect(await response.json()).toEqual({ detail: 'Request body too large.' });
	});

	it('answers 500 and logs no detail when the API fails', async () => {
		const lines: unknown[][] = [];
		const error = console.error;
		console.error = (...line: unknown[]) => lines.push(line);
		try {
			const { host } = await start({
				api: () =>
					Promise.reject(
						Object.assign(new Error('connect to postgresql://app:hunter2@db/hollerkey failed'), {
							code: 'ECONNREFUSED'
						})
					)
			});
			const response = await fetch(`http://${host}/api/config`);
			expect(response.status).toBe(500);
			expect(await response.json()).toEqual({ detail: 'Internal Server Error' });
		} finally {
			console.error = error;
		}
		expect(lines).toEqual([['An API request failed: Error (ECONNREFUSED)']]);
	});
});

describe('/ws on the server', () => {
	it('opens a socket as the guest of the handshake’s cookie', async () => {
		const { host } = await serving();
		const { cookie, guest } = await sessionOf(host);
		const ws = new WebSocket(`ws://${host}/ws`, { headers: { cookie } });
		const messages = inbox(ws);
		await opened(ws);
		ws.send(JSON.stringify({ type: 'hello', protocol: 1 }));
		expect(await messages.next()).toEqual({
			type: 'welcome',
			protocol: 1,
			ref: guest.ref,
			callsign: guest.callsign
		});
		// A rename over HTTP reaches the open socket.
		const renamed = await fetch(`http://${host}/api/guest`, {
			method: 'PATCH',
			headers: { cookie },
			body: JSON.stringify({ callsign: 'Night Owl' })
		});
		expect(renamed.status).toBe(200);
		expect(await messages.next()).toEqual({ type: 'guest', ref: guest.ref, callsign: 'Night Owl' });
		// Burning the identity closes it.
		const closing = closed(ws);
		await fetch(`http://${host}/api/guest`, { method: 'DELETE', headers: { cookie } });
		expect(await messages.next()).toMatchObject({ type: 'error', code: 'unauthorized' });
		expect(await closing).toBe(4401);
	});

	it('refuses a handshake from another site’s page with 403', async () => {
		const { host } = await serving();
		const { cookie } = await sessionOf(host);
		for (const origin of ['https://example.com', 'null']) {
			const ws = new WebSocket(`ws://${host}/ws`, { headers: { cookie, origin } });
			const failure = await new Promise<Error>((resolve) => ws.once('error', resolve));
			expect(failure.message).toContain('403');
		}
		const own = new WebSocket(`ws://${host}/ws`, { headers: { cookie, origin: `http://${host}` } });
		await opened(own);
		own.close();
	});

	it('closes a socket that sends a binary frame, or a frame over 64 KiB', async () => {
		const { host } = await serving();
		const { cookie } = await sessionOf(host);
		const binary = new WebSocket(`ws://${host}/ws`, { headers: { cookie } });
		await opened(binary);
		binary.send(Buffer.from([1, 2, 3]));
		expect(await closed(binary)).toBe(UNSUPPORTED_DATA);

		const large = new WebSocket(`ws://${host}/ws`, { headers: { cookie } });
		await opened(large);
		large.send(JSON.stringify({ type: 'hello', protocol: 1, pad: 'x'.repeat(MAX_FRAME_BYTES) }));
		// 1009: message too big.
		expect(await closed(large)).toBe(1009);
	});

	it('pings every socket, and ends one that does not answer', async () => {
		const { host, runtime } = await serving({ pingMs: 100 });
		const { cookie } = await sessionOf(host);
		const welcomed = async (ws: WebSocket) => {
			const messages = inbox(ws);
			await opened(ws);
			ws.send(JSON.stringify({ type: 'hello', protocol: 1 }));
			expect(await messages.next()).toMatchObject({ type: 'welcome' });
		};
		const answering = new WebSocket(`ws://${host}/ws`, { headers: { cookie } });
		const silent = new WebSocket(`ws://${host}/ws`, { headers: { cookie }, autoPong: false });
		const gone = closed(silent);
		await Promise.all([welcomed(answering), welcomed(silent)]);
		let pings = 0;
		answering.on('ping', () => (pings += 1));
		const guestId = [
			...(runtime.site as unknown as { attached: Map<string, unknown> }).attached.keys()
		][0];
		expect(runtime.site.sockets(guestId)).toBe(2);
		// 1006: the server ended the connection without a closing handshake.
		expect(await gone).toBe(1006);
		expect(pings).toBeGreaterThanOrEqual(1);
		expect(answering.readyState).toBe(WebSocket.OPEN);
		// The server let go of what the silent socket held.
		const deadline = Date.now() + 2000;
		while (runtime.site.sockets(guestId) !== 1 && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		expect(runtime.site.sockets(guestId)).toBe(1);
		answering.close();
	});
});

describe('a Walkie-Talkie channel’s floor on the server (P2.3)', () => {
	it('frees the floor when its holder’s socket stops answering pings', async () => {
		const { host } = await serving({ pingMs: 300 });
		const holder = await sessionOf(host);
		const listener = await sessionOf(host);
		const made = (await (
			await fetch(`http://${host}/api/rooms`, {
				method: 'POST',
				headers: { cookie: holder.cookie },
				body: JSON.stringify({ mode: 'walkie_talkie' })
			})
		).json()) as p.CreateRoomResponse;
		const room = made.room.id;

		/** A socket in the room, which has said hello and joined. */
		const inRoom = async (cookie: string, join: p.JoinMessage, autoPong: boolean) => {
			const ws = new WebSocket(`ws://${host}/ws`, { headers: { cookie }, autoPong });
			const messages = inbox(ws);
			await opened(ws);
			ws.send(JSON.stringify({ type: 'hello', protocol: 1 }));
			expect(await messages.next()).toMatchObject({ type: 'welcome' });
			ws.send(JSON.stringify(join));
			expect(await messages.next()).toMatchObject({ type: 'room' });
			return { ws, messages };
		};
		const silent = await inRoom(holder.cookie, { type: 'join', room, invite: null }, false);
		const gone = closed(silent.ws);
		const answering = await inRoom(
			listener.cookie,
			{ type: 'join', room: null, invite: made.invite.code },
			true
		);
		silent.ws.send(JSON.stringify({ type: 'floor.claim', room }));
		const heard: p.ServerMessage[] = [];
		for (;;) {
			const message = await answering.messages.next();
			heard.push(message);
			if (message.type === 'floor.state' && message.floor.holder === 0) break;
		}
		// The holder's socket misses a pong and is ended: the floor is free at once.
		expect(await gone).toBe(1006);
		for (;;) {
			const message = await answering.messages.next();
			if (message.type === 'room') {
				expect(message.room.floor).toMatchObject({ holder: null });
				expect(message.room.members.map((one) => one.ref)).toEqual([listener.guest.ref]);
				break;
			}
		}
		answering.ws.close();
	});
});

describe('the files the server publishes', () => {
	it('serves /voice-files.json when the release has one', async () => {
		const list = JSON.stringify({ format: 1, voice: {}, page: {} });
		const { host } = await start({ voiceFiles: list });
		const response = await fetch(`http://${host}/voice-files.json`);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json');
		expect(response.headers.get('cache-control')).toBe('no-cache');
		expect(await response.text()).toBe(list);
		const head = await fetch(`http://${host}/voice-files.json`, { method: 'HEAD' });
		expect(head.headers.get('content-length')).toBe(String(list.length));
		expect(await head.text()).toBe('');
		// Without one, the path is a page's like any other.
		const without = await start();
		expect(await (await fetch(`http://${without.host}/voice-files.json`)).text()).toBe(
			'page /voice-files.json'
		);
	});

	it('serves the site association file for invite links once the app has an id', async () => {
		const appIds = appIdsFrom(' D9QMP3LP8H.com.hollerkey.app , ');
		expect(appIds).toEqual(['D9QMP3LP8H.com.hollerkey.app']);
		const { host } = await start({ appIds });
		const response = await fetch(`http://${host}/.well-known/apple-app-site-association`, {
			redirect: 'manual'
		});
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json');
		expect(await response.json()).toEqual({
			applinks: {
				details: [
					{
						appIDs: ['D9QMP3LP8H.com.hollerkey.app'],
						components: [{ '/': '/r/*', comment: 'A room’s invite link' }]
					}
				]
			}
		});
		const without = await start();
		expect(
			await (await fetch(`http://${without.host}/.well-known/apple-app-site-association`)).text()
		).toBe('page /.well-known/apple-app-site-association');
		expect(appIdsFrom(undefined)).toEqual([]);
		expect(() => appSiteAssociation(['com.hollerkey.app'])).toThrow(/not an app id/);
	});
});

describe('shutting down', () => {
	it('lets an open request finish, then stops listening', async () => {
		const slow: Handler = (req, res) => setTimeout(() => res.end(`late ${req.url}`), 200);
		const app = createApp({ handler: slow, shutdownTimeoutMs: 2000 });
		const host = await listen(app.server);
		const pending = fetch(`http://${host}/security`);
		await new Promise((resolve) => setTimeout(resolve, 50));
		await Promise.all([
			app.close(),
			expect((await pending).text()).resolves.toBe('late /security')
		]);
		await expect(fetch(`http://${host}/healthz`)).rejects.toThrow();
	});

	it('closes room sockets with 1012 without dropping rooms or notifying voice (D-8, P6.4)', async () => {
		let closedCalls = 0;
		const app = createApp({
			handler: (_req, res) => res.end('ok'),
			shutdownTimeoutMs: 2000,
			sockets: {
				allowed: () => true,
				open: () => ({
					receive() {},
					closed() {
						closedCalls++;
					},
					idle: async () => {}
				})
			}
		});
		const host = await listen(app.server);
		const ws = new WebSocket(`ws://${host}/ws`);
		await opened(ws);
		const code = closed(ws);
		await app.close();
		expect(await code).toBe(1012);
		expect(closedCalls).toBe(0);
	});
});
