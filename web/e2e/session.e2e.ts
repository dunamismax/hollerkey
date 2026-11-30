// Named apart from the browser's own WebSocket, which the pages below use.
import { WebSocket as NodeSocket } from 'ws';
import type {
	ConfigResponse,
	GuestResponse,
	ServerMessage,
	SessionResponse
} from '../src/lib/protocol-v1.ts';
import { expect, sparePort, test } from './fixtures.ts';
import { SiteServer } from './server.ts';

// Anonymous guest sessions and the room socket's opening (P0.3), driven from a
// real page: the browser's own fetch, cookie jar and WebSocket against the
// built Node server.

/** What a page's socket saw: its messages, and the code it closed with. */
interface Heard {
	messages: ServerMessage[];
	closed: number | null;
}

declare global {
	interface Window {
		__heard: Heard;
		__socket: WebSocket;
	}
}

test('a first visit makes a guest, and the page never sees the session cookie', async ({
	page,
	context,
	cspViolations
}) => {
	// The design kit's page: the console (P3.1) would make the guest itself on load.
	await page.goto('/style');
	const config = await page.evaluate(
		async () => (await (await fetch('/api/config')).json()) as ConfigResponse
	);
	expect(config).toEqual({ protocol: 1, callsign_min: 2, callsign_max: 24, oldest_app_build: 1 });

	const first = await page.evaluate(
		async () => (await (await fetch('/api/session', { method: 'POST' })).json()) as SessionResponse
	);
	expect(first.created).toBe(true);
	expect(first.ref).toMatch(/^[0-9a-f]{16}$/);
	expect(first.callsign).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ [1-9][0-9]$/);

	// HttpOnly: the cookie is in the browser's jar, and no script can read it.
	expect(await page.evaluate(() => document.cookie)).toBe('');
	const cookies = await context.cookies();
	expect(cookies).toHaveLength(1);
	expect(cookies[0]).toMatchObject({
		name: 'hk_session',
		httpOnly: true,
		sameSite: 'Lax',
		path: '/',
		// Plain HTTP on this machine; everywhere else the cookie is Secure (server/app.spec.ts).
		secure: false
	});
	expect(cookies[0].value).toMatch(/^s1\.g_[A-Za-z0-9_-]{16}\.[0-9]+\.[0-9a-f]{64}$/);
	// About 180 days.
	expect(cookies[0].expires - Date.now() / 1000).toBeGreaterThan(179 * 24 * 3600);

	// A reload is the same guest.
	await page.reload();
	const again = await page.evaluate(
		async () => (await (await fetch('/api/session', { method: 'POST' })).json()) as SessionResponse
	);
	expect(again).toEqual({ ...first, created: false });
	expect(cspViolations).toEqual([]);
});

test('a page opens the room socket, hears its new callsign, and is cut off when it burns its identity', async ({
	page,
	context,
	cspViolations
}) => {
	await page.goto('/style');
	const guest = await page.evaluate(async () => {
		const session = (await (
			await fetch('/api/session', { method: 'POST' })
		).json()) as SessionResponse;
		const heard: Heard = { messages: [], closed: null };
		const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws`);
		socket.addEventListener('message', (event) =>
			heard.messages.push(JSON.parse(String(event.data)) as ServerMessage)
		);
		socket.addEventListener('close', (event) => (heard.closed = event.code));
		await new Promise((resolve, reject) => {
			socket.addEventListener('open', resolve);
			socket.addEventListener('error', reject);
		});
		socket.send(JSON.stringify({ type: 'hello', protocol: 1 }));
		window.__heard = heard;
		window.__socket = socket;
		return session;
	});
	const heard = () => page.evaluate(() => window.__heard);
	await expect
		.poll(async () => (await heard()).messages)
		.toEqual([{ type: 'welcome', protocol: 1, ref: guest.ref, callsign: guest.callsign }]);

	// A message the server does not serve is refused, and the socket stays open.
	await page.evaluate(() => window.__socket.send(JSON.stringify({ type: 'hand.raise' })));
	await expect
		.poll(async () => (await heard()).messages.at(-1))
		.toEqual({
			type: 'error',
			code: 'bad_request',
			message: 'Invalid message: type: is not a known type'
		});

	const renamed = await page.evaluate(async () => {
		const response = await fetch('/api/guest', {
			method: 'PATCH',
			body: JSON.stringify({ callsign: '  Night   Owl ' })
		});
		return { status: response.status, body: (await response.json()) as GuestResponse };
	});
	expect(renamed).toEqual({ status: 200, body: { ref: guest.ref, callsign: 'Night Owl' } });
	await expect
		.poll(async () => (await heard()).messages.at(-1))
		.toEqual({
			type: 'guest',
			ref: guest.ref,
			callsign: 'Night Owl'
		});
	const refused = await page.evaluate(async () => {
		const response = await fetch('/api/guest', {
			method: 'PATCH',
			body: JSON.stringify({ callsign: 'Host' })
		});
		return response.status;
	});
	expect(refused).toBe(400);

	// Burn the identity: the cookie goes, the socket closes, and the next visit is someone new.
	const burned = await page.evaluate(
		async () => (await fetch('/api/guest', { method: 'DELETE' })).status
	);
	expect(burned).toBe(204);
	await expect.poll(async () => (await heard()).closed).toBe(4401);
	expect((await heard()).messages.at(-1)).toMatchObject({ type: 'error', code: 'unauthorized' });
	expect(await context.cookies()).toEqual([]);
	const next = await page.evaluate(
		async () => (await (await fetch('/api/session', { method: 'POST' })).json()) as SessionResponse
	);
	expect(next.created).toBe(true);
	expect(next.ref).not.toBe(guest.ref);
	expect(cspViolations).toEqual([]);
});

test('a socket without a session is told so and closed', async ({ page }) => {
	await page.goto('/style');
	const heard = await page.evaluate(
		() =>
			new Promise<Heard>((resolve) => {
				const heard: Heard = { messages: [], closed: null };
				const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws`);
				socket.addEventListener('open', () =>
					socket.send(JSON.stringify({ type: 'hello', protocol: 1 }))
				);
				socket.addEventListener('message', (event) =>
					heard.messages.push(JSON.parse(String(event.data)) as ServerMessage)
				);
				socket.addEventListener('close', (event) => {
					heard.closed = event.code;
					resolve(heard);
				});
			})
	);
	expect(heard).toEqual({
		messages: [
			{
				type: 'error',
				code: 'unauthorized',
				message: 'Your session has ended. Reload the page to start a new one.'
			}
		],
		closed: 1008
	});
});

test('refuses another site’s page: unsafe requests with 403, and the socket’s handshake', async ({
	request,
	server
}) => {
	const made = await request.post('/api/session');
	expect(made.status()).toBe(200);
	const guest = (await made.json()) as SessionResponse;
	const cookie = made.headers()['set-cookie'].split(';')[0];

	for (const origin of ['https://example.com', 'null']) {
		for (const [method, path] of [
			['POST', '/api/session'],
			['PATCH', '/api/guest'],
			['DELETE', '/api/guest']
		]) {
			const response = await request.fetch(path, {
				method,
				headers: { origin, cookie },
				data: { callsign: 'Night Owl' }
			});
			expect(response.status(), `${method} ${path} from ${origin}`).toBe(403);
			expect(await response.json()).toEqual({
				detail: 'Requests from other sites are not allowed.'
			});
		}
		const socket = new NodeSocket(`${server.url.replace(/^http/, 'ws')}/ws`, {
			headers: { origin, cookie }
		});
		const failure = await new Promise<Error>((resolve) => socket.once('error', resolve));
		expect(failure.message).toContain('403');
	}
	// The guest is as they were: nothing was renamed or burned on another site's say-so.
	const still = await request.post('/api/session', { headers: { origin: server.url, cookie } });
	expect(await still.json()).toEqual({ ...guest, created: false });
});

test('answers the API’s own errors, never a page', async ({ request }) => {
	const missing = await request.get('/api/nothing');
	expect(missing.status()).toBe(404);
	expect(await missing.json()).toEqual({ detail: 'Not Found' });
	expect(missing.headers()['cache-control']).toBe('no-store');
	expect(missing.headers()['x-content-type-options']).toBe('nosniff');
	const method = await request.get('/api/session');
	expect(method.status()).toBe(405);
	const anonymous = await request.delete('/api/guest');
	expect(anonymous.status()).toBe(401);
	const large = await request.patch('/api/guest', { data: { callsign: 'x'.repeat(20_000) } });
	expect(large.status()).toBe(413);
});

test('serves the site association file for invite links only once the app has an id', async ({
	request
}, testInfo) => {
	expect((await request.get('/.well-known/apple-app-site-association')).status()).toBe(404);
	// Every release has its list of file hashes since P1.4; since the room page
	// runs voice (P3.2) its `voice` names the SFrame worker.
	const files = await request.get('/voice-files.json');
	expect(files.status()).toBe(200);
	const list = (await files.json()) as { format: number; voice: Record<string, string> };
	expect(list.format).toBe(1);
	expect(Object.keys(list.voice).some((file) => file.includes('sframe.worker'))).toBe(true);

	const withApp = new SiteServer(sparePort(testInfo.parallelIndex), {
		env: { HOLLERKEY_APPLE_APP_IDS: 'D9QMP3LP8H.com.hollerkey.app' }
	});
	await withApp.start();
	try {
		const response = await request.get(`${withApp.url}/.well-known/apple-app-site-association`, {
			maxRedirects: 0
		});
		expect(response.status()).toBe(200);
		expect(response.headers()['content-type']).toBe('application/json');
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
	} finally {
		await withApp.stop();
	}
});

test('a release candidate answers /healthz and nothing else of the room server', async ({
	request
}, testInfo) => {
	const candidate = new SiteServer(sparePort(testInfo.parallelIndex), { candidate: true });
	await candidate.start();
	try {
		const health = await request.get(`${candidate.url}/healthz`);
		expect(health.status()).toBe(200);
		expect(await health.json()).toEqual({ status: 'ok', revision: null });
		// Pages are served, so the deploy can look at them.
		expect((await request.get(candidate.url)).status()).toBe(200);
		// The API is not: its paths fall through to the pages, which have none.
		expect((await request.get(`${candidate.url}/api/config`)).status()).toBe(404);
		const session = await request.post(`${candidate.url}/api/session`, {
			headers: { origin: candidate.url }
		});
		expect(session.status()).toBe(404);
		expect(session.headers()['set-cookie']).toBeUndefined();
		// And the socket is turned away: 1013, try again later.
		const socket = new NodeSocket(`${candidate.url.replace(/^http/, 'ws')}/ws`);
		const code = await new Promise<number>((resolve) => socket.once('close', resolve));
		expect(code).toBe(1013);
	} finally {
		await candidate.stop();
	}
});
