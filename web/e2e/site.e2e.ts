import AxeBuilder from '@axe-core/playwright';
import { expect, noOverflow, test } from './fixtures.ts';

// The Node server: pages, assets and headers come from SvelteKit's handler,
// and /healthz from the server itself.

test('serves pages and assets with the site headers', async ({ request }) => {
	const html = await request.get('/');
	expect(html.status()).toBe(200);
	const headers = html.headers();
	expect(headers['cache-control']).toBe('no-cache');
	expect(headers['x-frame-options']).toBe('DENY');
	expect(headers['x-content-type-options']).toBe('nosniff');
	expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
	expect(headers['permissions-policy']).toBe('camera=(), microphone=(self), geolocation=()');
	const policy = headers['content-security-policy'];
	expect(policy).toContain("default-src 'self';");
	// WebAssembly is allowed for noise suppression (D-9), and no other script.
	expect(policy).toMatch(/script-src 'self' 'wasm-unsafe-eval' 'sha256-[^']+';/);
	expect(policy).toContain("style-src 'self';");
	expect(policy).toMatch(/connect-src 'self' ws:\/\/127\.0\.0\.1:\d+;/);
	expect(policy).toContain("object-src 'none';");
	expect(policy).toContain("frame-ancestors 'none'");
	expect((await request.get('/some/route')).status()).toBe(404);

	const asset = (await html.text()).match(/_app\/immutable\/[^"']+\.js/)?.[0];
	expect(asset).toBeTruthy();
	const script = await request.get(`/${asset}`);
	expect(script.status()).toBe(200);
	expect(script.headers()['cache-control']).toMatch(/^public, ?max-age=31536000, ?immutable$/);
	expect((await request.get('/_app/immutable/missing.js')).status()).toBe(404);

	expect((await request.get('/robots.txt')).status()).toBe(200);
	expect((await request.get('/favicon.svg')).headers()['content-type']).toContain('image/svg+xml');
});

test('answers /healthz, never cached', async ({ request }) => {
	const health = await request.get('/healthz');
	expect(health.status()).toBe(200);
	expect(health.headers()['cache-control']).toBe('no-store');
	// No REVISION file beside a local build: a release's commit is checked on deploy.
	expect(await health.json()).toEqual({ status: 'ok', revision: null });
});

test('shows the shell under the policy, within the screen, and accessibly', async ({
	page,
	cspViolations
}) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1, name: 'HollerKey' })).toBeVisible();
	await expect(page).toHaveTitle('Free encrypted walkie-talkie and voice rooms · HollerKey');
	await noOverflow(page);
	// Voice and audio only (D-1): the shell has nowhere to type a message. Its one
	// field takes a channel code or a link (P2.2), which goes nowhere but the address bar.
	await expect(page.locator('input, textarea, [contenteditable]')).toHaveCount(1);
	await expect(page.getByTestId('channel-code')).toHaveAttribute('maxlength', '512');
	await expect(page.locator('textarea, [contenteditable]')).toHaveCount(0);
	const { violations } = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
		.analyze();
	expect(violations).toEqual([]);
	expect(cspViolations).toEqual([]);
});

test('shows the design kit under the policy, within the screen, accessibly and unindexed', async ({
	page,
	cspViolations
}) => {
	await page.goto('/style');
	await expect(page.getByRole('heading', { level: 1, name: 'Design kit' })).toBeVisible();
	await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
	await noOverflow(page);
	// Every sprite drew: each glyph has a background image and the kit's size.
	const glyphs = page.locator('.sprite.glyph:not(.small)');
	await expect(glyphs).toHaveCount(18);
	for (const box of await glyphs.evaluateAll((all) =>
		all.map((el) => {
			const style = getComputedStyle(el);
			return [style.backgroundImage.startsWith('url('), style.width, style.height];
		})
	))
		expect(box).toEqual([true, '24px', '24px']);
	// The push-to-talk key's size is the same in every state.
	const keys = await page
		.locator('.ui-ptt:not(.compact)')
		.evaluateAll((all) => all.map((el) => [el.clientWidth, el.clientHeight]));
	expect(keys).toEqual([
		[176, 176],
		[176, 176]
	]);
	const { violations } = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
		.analyze();
	expect(violations).toEqual([]);
	expect(cspViolations).toEqual([]);
});
