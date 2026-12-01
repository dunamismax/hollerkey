import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headTags, PUBLIC_PAGES, SITE_URL, sitemap, SOCIAL_CARD } from './pages.ts';

const ROUTES = new URL('../../routes/', import.meta.url);
const STATIC = new URL('../../../static/', import.meta.url);

describe('the public pages (P3.5)', () => {
	it('each has a route rendered on the server, and nothing else claims to be one', () => {
		for (const page of PUBLIC_PAGES) {
			if (page.path === '/') continue;
			const dir = new URL(`.${page.path}/`, ROUTES);
			expect(existsSync(new URL('+page.svelte', dir)), page.path).toBe(true);
			expect(readFileSync(new URL('+page.ts', dir), 'utf8')).toContain('export const ssr = true;');
		}
		const rendered = readdirSync(ROUTES, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.filter((entry) => existsSync(new URL(`./${entry.name}/+page.ts`, ROUTES)))
			.filter((entry) =>
				readFileSync(new URL(`./${entry.name}/+page.ts`, ROUTES), 'utf8').includes('ssr = true')
			)
			.map((entry) => `/${entry.name}`);
		// The offline notice renders on the server too, but is no page to find.
		expect(rendered.filter((path) => path !== '/offline').sort()).toEqual(
			PUBLIC_PAGES.map((page) => page.path)
				.filter((path) => path !== '/')
				.sort()
		);
	});

	it('lists every public page in the sitemap, and nothing of a room', () => {
		const xml = sitemap();
		for (const page of PUBLIC_PAGES) expect(xml).toContain(`<loc>${SITE_URL}${page.path}</loc>`);
		expect(xml).not.toContain('/r/');
		expect(xml).not.toContain('/settings');
		expect(xml.match(/<url>/g)).toHaveLength(PUBLIC_PAGES.length);
	});

	it('gives each a description, a canonical address and a social card that exists', () => {
		expect(existsSync(new URL(`.${SOCIAL_CARD.path}`, STATIC))).toBe(true);
		for (const page of PUBLIC_PAGES) {
			expect(page.description.length).toBeGreaterThan(50);
			expect(page.description.length).toBeLessThan(200);
			expect(headTags(page)).toContainEqual({ kind: 'canonical', href: `${SITE_URL}${page.path}` });
		}
	});

	it('asks robots for the sitemap', () => {
		expect(readFileSync(new URL('./robots.txt', STATIC), 'utf8')).toContain(
			`Sitemap: ${SITE_URL}/sitemap.xml`
		);
	});
});
