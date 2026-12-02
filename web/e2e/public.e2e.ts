import { createHash } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { PUBLIC_PAGES, SITE_URL } from '../src/lib/site/pages.ts';
import { expect, noOverflow, test } from './fixtures.ts';

// The public pages (P3.5): rendered on the server, so they read whole with no
// script; each with its title, description, canonical address and social card;
// the sitemap and robots.txt; the console's head written by the server; and
// the installable app's manifest, with its offline notice shown by the
// service worker when the network is gone.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PAGES = PUBLIC_PAGES.filter((page) => page.path !== '/');

test('each public page reads whole with no script, under the policy, and accessibly', async ({
	browser,
	baseURL,
	page
}) => {
	test.setTimeout(60_000);
	const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
	const bare = await context.newPage();
	for (const entry of PAGES) {
		const response = await bare.goto(entry.path);
		expect(response?.status(), entry.path).toBe(200);
		expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
		await expect(bare).toHaveTitle(`${entry.title} · HollerKey`);
		await expect(bare.getByRole('heading', { level: 1, name: entry.title })).toBeVisible();
		await expect(bare.locator('meta[name="description"]')).toHaveAttribute(
			'content',
			entry.description
		);
		await expect(bare.locator('link[rel="canonical"]')).toHaveAttribute(
			'href',
			`${SITE_URL}${entry.path}`
		);
		await expect(bare.locator('meta[property="og:image"]')).toHaveAttribute(
			'content',
			`${SITE_URL}/icons/icon-512.png`
		);
		await expect(bare.locator('meta[name="robots"]')).toHaveCount(0);
		// Every public page links every other, and the console.
		const nav = bare.getByRole('navigation', { name: 'About HollerKey' });
		const links = nav.getByRole('link');
		const linked: [string, string | null][] = [];
		for (let i = 0; i < (await links.count()); i++) {
			const href = (await links.nth(i).getAttribute('href')) ?? '';
			linked.push([
				new URL(href, `${baseURL}${entry.path}`).pathname,
				await links.nth(i).getAttribute('aria-current')
			]);
		}
		expect(linked).toEqual(
			PAGES.map((other) => [other.path, other.path === entry.path ? 'page' : null])
		);
		await expect(bare.getByRole('link', { name: 'Open the console' })).toBeVisible();
	}
	await context.close();
	// With its script, as most read it: within the screen, and accessibly.
	for (const entry of PAGES) {
		await page.goto(entry.path);
		await expect(page.getByRole('heading', { level: 1, name: entry.title })).toBeVisible();
		await noOverflow(page);
		const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
		expect(violations, entry.path).toEqual([]);
	}
});

test('the privacy page and terms say what the code does', async ({ page }) => {
	await page.goto('/privacy');
	const privacy = page.getByRole('main');
	await expect(privacy).toContainText('180 days after your last visit');
	await expect(privacy).toContainText('until nobody has joined it for 30 days');
	await expect(privacy).toContainText('keeps no access log');
	// The pages' shared classes are generated (text.ts is in app.css's @source).
	const bullets = privacy.locator('ul').first();
	expect(await bullets.evaluate((ul) => getComputedStyle(ul).listStyleType)).toBe('disc');
	expect(await bullets.evaluate((ul) => getComputedStyle(ul).paddingLeft)).toBe('24px');
	await page.goto('/terms');
	await expect(page.getByRole('main')).toContainText(
		'If 3 people report the same person from 3 different rooms and 3 different networks within 24 hours'
	);
	// The notices of the packages the pages bundle, which the terms link (P7.2).
	await expect(page.getByRole('link', { name: 'third-party notices' })).toHaveAttribute(
		'href',
		'/third-party-notices.txt'
	);
	const notices = await page.request.get('/third-party-notices.txt');
	expect(notices.status()).toBe(200);
	expect(notices.headers()['content-type']).toMatch(/^text\/plain/);
	expect(await notices.text()).toContain('== mediasoup-client ');
	await page.goto('/support');
	await expect(page.getByRole('link', { name: 'GitHub' })).toHaveAttribute(
		'href',
		'https://github.com/dunamismax/hollerkey/issues'
	);
	await expect(page.getByRole('link', { name: 'Codeberg' })).toHaveAttribute(
		'href',
		'https://codeberg.org/dunamismax/hollerkey/issues'
	);
	await page.goto('/security');
	const files = await page.request.get('/voice-files.json');
	expect(files.status()).toBe(200);
	// The service worker sees every page load, so it is listed with its hash.
	const list = (await files.json()) as { page: Record<string, string> };
	const worker = await page.request.get('/service-worker.js');
	const hash = createHash('sha256')
		.update(await worker.body())
		.digest('hex');
	expect(list.page['/service-worker.js']).toBe(hash);
	await expect(page.getByRole('link', { name: '/voice-files.json' })).toBeVisible();
});

test('the sitemap, robots.txt and the console’s head', async ({ request }) => {
	const sitemap = await request.get('/sitemap.xml');
	expect(sitemap.status()).toBe(200);
	expect(sitemap.headers()['content-type']).toContain('application/xml');
	const xml = await sitemap.text();
	for (const entry of PUBLIC_PAGES) expect(xml).toContain(`<loc>${SITE_URL}${entry.path}</loc>`);
	expect(xml).not.toContain('/r/');
	expect(await (await request.get('/robots.txt')).text()).toContain(
		`Sitemap: ${SITE_URL}/sitemap.xml`
	);
	// The console renders in the browser alone; its head is the server's.
	const html = await (await request.get('/')).text();
	expect(html).toContain(`<link rel="canonical" href="${SITE_URL}/" />`);
	expect(html).toContain('<meta property="og:title" content="Free encrypted walkie-talkie');
	expect(html).toMatch(/<link rel="manifest" href="\.?\/manifest\.webmanifest"/);
	// The offline notice is no page to find.
	expect(await (await request.get('/offline')).text()).toContain(
		'<meta name="robots" content="noindex"'
	);
});

test('installs as an app: its manifest and icons, and an offline notice', async ({
	page,
	context,
	browserName
}) => {
	const manifest = await (await page.request.get('/manifest.webmanifest')).json();
	expect(manifest).toMatchObject({
		name: 'HollerKey',
		start_url: '/',
		scope: '/',
		display: 'standalone'
	});
	for (const icon of manifest.icons as { src: string; sizes: string; type: string }[]) {
		const file = await page.request.get(icon.src);
		expect(file.status(), icon.src).toBe(200);
		expect(file.headers()['content-type']).toContain(icon.type);
	}
	expect(
		manifest.icons.some((icon: { purpose?: string; sizes: string }) => icon.purpose === 'maskable')
	).toBe(true);
	expect(manifest.icons.some((icon: { sizes: string }) => icon.sizes === '512x512')).toBe(true);

	// The service worker: offline, a page shows the notice, styled; online, the page itself.
	// Playwright drives service workers in Chromium; the others' workers are the browsers' own.
	test.skip(browserName !== 'chromium', 'service workers under Playwright: Chromium');
	await page.goto('/how-it-works');
	await page.evaluate(async () => {
		const registration = await navigator.serviceWorker.ready;
		return registration.active?.state;
	});
	await context.setOffline(true);
	await page.goto('/how-it-works');
	await expect(page.getByRole('heading', { level: 1, name: 'You are offline' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Try again' })).toBeVisible();
	// Its stylesheet came from the cache: the notice is laid out, not bare HTML.
	const centered = await page
		.getByRole('main')
		.evaluate((main) => getComputedStyle(main).justifyContent);
	expect(centered).toBe('center');
	await context.setOffline(false);
	await page.goto('/how-it-works');
	await expect(page.getByRole('heading', { level: 1, name: 'How it works' })).toBeVisible();
	// Nothing but the notice and its files is kept: no page the network answered.
	const kept = await page.evaluate(async () => {
		const names = await caches.keys();
		const paths: string[] = [];
		for (const name of names) {
			for (const request of await (await caches.open(name)).keys()) {
				paths.push(new URL(request.url).pathname);
			}
		}
		return paths;
	});
	expect(kept).toContain('/offline');
	expect(
		kept.filter((path) => !/^\/(offline|_app\/immutable\/.+\.css|.+\.(svg|png))$/.test(path))
	).toEqual([]);
});
