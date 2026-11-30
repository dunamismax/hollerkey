import type { ServerMessage, SessionResponse } from '../src/lib/protocol-v1.ts';
import { expect, noOverflow, withCsp as test } from './fixtures.ts';

// Runs against a deployed site; see playwright.live.config.ts (P0.4). Every
// request goes through Caddy, as a visitor's does.

declare global {
	interface Window {
		__live: { messages: ServerMessage[]; closed: number | null };
	}
}

test.afterEach(({ cspViolations }) => {
	expect(cspViolations).toEqual([]);
});

test('serves the client with the site headers', async ({ request, baseURL }) => {
	const html = await request.get('/');
	expect(html.status()).toBe(200);
	const headers = html.headers();
	expect(headers['cache-control']).toBe('no-cache');
	expect(headers['x-frame-options']).toBe('DENY');
	expect(headers['x-content-type-options']).toBe('nosniff');
	expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
	expect(headers['permissions-policy']).toBe('camera=(), microphone=(self), geolocation=()');
	if (baseURL?.startsWith('https:')) {
		expect(headers['strict-transport-security']).toMatch(/^max-age=\d+/);
	}
	// The page's own policy: 'self', WebAssembly for noise suppression, and the
	// hash of SvelteKit's start-up script. Caddy adds none of its own to a page.
	const policy = headers['content-security-policy'];
	expect(policy).toMatch(/script-src 'self' 'wasm-unsafe-eval' 'sha256-[^']+';/);
	// Sockets to the site's own host alone: wss://hollerkey.com behind Caddy.
	const host = new URL(baseURL!).host.replace(/\./g, '\\.');
	expect(policy).toMatch(new RegExp(`connect-src 'self' wss?://${host};`));
	// A reload's 304 must not bring a different policy: Chromium would apply it to
	// the cached page and block the start-up script.
	const again = await request.get('/', { headers: { 'if-none-match': headers['etag'] } });
	expect(again.status()).toBe(304);
	expect(again.headers()['content-security-policy'] ?? policy).toBe(policy);

	expect((await request.get('/some/route')).status()).toBe(404);
	const asset = (await html.text()).match(/_app\/immutable\/[^"']+\.js/)?.[0];
	expect(asset).toBeTruthy();
	const script = await request.get(`/${asset}`);
	expect(script.status()).toBe(200);
	expect(script.headers()['cache-control']).toMatch(/^public, ?max-age=31536000, ?immutable$/);
	expect((await request.get('/_app/immutable/missing.js')).status()).toBe(404);

	const health = await request.get('/healthz');
	expect(health.status()).toBe(200);
	expect(health.headers()['cache-control']).toBe('no-store');
	expect(await health.json()).toMatchObject({ status: 'ok', database: 'ok' });
	const config = await request.get('/api/config');
	expect(config.ok()).toBe(true);
	expect((await config.json()).protocol).toBe(1);
	// Behind Caddy, the API's answers carry its policy.
	if (baseURL?.startsWith('https:')) {
		expect(config.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
	}
});

test('names the app for invite links', async ({ request }) => {
	// iOS reads this before an invite link opens the app (P4.2): the app's id and /r/* alone.
	const association = await request.get('/.well-known/apple-app-site-association');
	expect(association.status()).toBe(200);
	expect(association.headers()['content-type']).toContain('application/json');
	const { applinks } = await association.json();
	expect(applinks.details).toEqual([
		{
			appIDs: ['D9QMP3LP8H.com.hollerkey.app'],
			components: [{ '/': '/r/*', comment: 'A room’s invite link' }]
		}
	]);
});

test('www sends visitors to the site', async ({ request, baseURL }) => {
	test.skip(!baseURL?.startsWith('https://hollerkey.com'), 'only the public site has www');
	const response = await request.get('https://www.hollerkey.com/some/path?x=1', {
		maxRedirects: 0
	});
	expect(response.status()).toBe(301);
	expect(response.headers()['location']).toBe('https://hollerkey.com/some/path?x=1');
});

test('shows the page within the screen', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1, name: 'HollerKey' })).toBeVisible();
	await noOverflow(page);
	// Voice and audio only (D-1): nowhere to type a message.
	await expect(page.locator('textarea, [contenteditable]')).toHaveCount(0);
});

test('a guest opens the room socket through the proxy and burns its identity', async ({
	page,
	context
}) => {
	await page.goto('/style');
	const guest = await page.evaluate(async () => {
		const session = (await (
			await fetch('/api/session', { method: 'POST' })
		).json()) as SessionResponse;
		const heard: Window['__live'] = { messages: [], closed: null };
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
		window.__live = heard;
		return session;
	});
	expect(guest.created).toBe(true);
	const heard = () => page.evaluate(() => window.__live);
	await expect
		.poll(async () => (await heard()).messages)
		.toEqual([{ type: 'welcome', protocol: 1, ref: guest.ref, callsign: guest.callsign }]);
	// The session cookie is HttpOnly and Secure behind Caddy: the page never sees it.
	const [cookie] = await context.cookies();
	expect(cookie).toMatchObject({ name: 'hk_session', httpOnly: true, sameSite: 'Lax' });
	if (page.url().startsWith('https:')) expect(cookie.secure).toBe(true);
	expect(await page.evaluate(() => document.cookie)).toBe('');

	// Burn it: the guest's row goes, its socket closes and the cookie is cleared.
	const burned = await page.evaluate(
		async () => (await fetch('/api/guest', { method: 'DELETE' })).status
	);
	expect(burned).toBe(204);
	await expect.poll(async () => (await heard()).closed).toBe(4401);
	expect(await context.cookies()).toEqual([]);
});
