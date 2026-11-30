import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp, TRY_AGAIN_LATER, type App, type Handler } from './app.ts';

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

	it('turns /ws sockets away until rooms are served', async () => {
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
});
