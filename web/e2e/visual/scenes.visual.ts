// Screenshots of fixed scenes, for comparing two builds pixel for pixel (P0.5).
//
// A scene is a page at a size and a pixel density, with motion reduced (every lamp
// and speaking ring stands still) and a scene only saved once two captures in a row
// agree. The console (P3.1) is shown to a fixed guest, its session answered here so
// its callsign is the same in every capture; the room's screens follow with P3.2.
//
//   VISUAL_OUT=../artifacts/visual/before-1 pnpm visual   at the old commit, two or three times
//   VISUAL_OUT=../artifacts/visual/after pnpm visual      at the new one
//   pnpm visual:compare ../artifacts/visual/before-{1,2} ../artifacts/visual/after
//
// Several "before" runs, because browsers do not draw every pixel the same way twice;
// the comparison accepts only the pixels where the "before" runs themselves disagree.

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { SiteServer } from '../server.ts';

const WEB = resolve(import.meta.dirname, '..', '..');
const OUT = resolve(WEB, process.env.VISUAL_OUT ?? '../artifacts/visual/current');
/** Each worker's site: 8970 and up, clear of the browser tests' 8900s and 8950s. */
const FIRST_PORT = Number(process.env.VISUAL_PORT ?? 8970);

/** Every size at every density, and a laptop at one. */
const CONFIGS = [
	...[
		{ width: 375, height: 812 }, // a phone
		{ width: 768, height: 1024 }, // a tablet held upright
		{ width: 1440, height: 900 } // a desktop
	].flatMap((size) => [1, 2, 3].map((density) => ({ size, density }))),
	{ size: { width: 1024, height: 768 }, density: 1 } // a laptop
];

/** The scenes: a name and the page it shows. */
const SCENES: { name: string; path: string; ready?: string }[] = [
	{ name: 'console', path: '/', ready: 'On the air' },
	{ name: 'style', path: '/style' },
	// The public pages and the offline notice (P3.5).
	{ name: 'how-it-works', path: '/how-it-works', ready: 'Three kinds of room' },
	{ name: 'privacy', path: '/privacy', ready: 'Your identity' },
	{ name: 'offline', path: '/offline', ready: 'You are offline' }
];

/** The fixed guest the console shows. */
const GUEST = { ref: 'VisualGuestRef01', callsign: 'Ridge Lark 42', created: false };

/** Two captures in a row that agree, so a page still settling is never saved. */
async function steady(page: Page): Promise<Buffer> {
	let last = await page.screenshot({ fullPage: true, animations: 'disabled' });
	for (let i = 0; i < 10; i++) {
		const next = await page.screenshot({ fullPage: true, animations: 'disabled' });
		if (next.equals(last)) return next;
		last = next;
	}
	throw new Error('the page never settled');
}

test('captures every scene at every size and density', async ({ browser }, testInfo) => {
	const site = new SiteServer(FIRST_PORT + testInfo.parallelIndex);
	await site.start();
	try {
		for (const { size, density } of CONFIGS) {
			const context = await browser.newContext({
				viewport: size,
				deviceScaleFactor: density,
				reducedMotion: 'reduce',
				colorScheme: 'dark',
				locale: 'en-US',
				timezoneId: 'UTC'
			});
			await context.route('**/api/session', (route) => route.fulfill({ json: GUEST }));
			const page = await context.newPage();
			for (const scene of SCENES) {
				await page.goto(`${site.url}${scene.path}`);
				await expect(page.locator('h1')).toBeVisible();
				if (scene.ready) await expect(page.getByText(scene.ready)).toBeVisible();
				await page.evaluate(() => document.fonts.ready);
				const shot = await steady(page);
				const dir = resolve(OUT, testInfo.project.name, `${size.width}x${size.height}@${density}x`);
				mkdirSync(dir, { recursive: true });
				writeFileSync(resolve(dir, `${scene.name}.png`), shot);
			}
			await context.close();
		}
	} finally {
		await site.stop();
	}
});
