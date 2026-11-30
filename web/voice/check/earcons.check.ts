// Radio earcons (P2.3) in each engine: every cue, synthesized on the page and
// played through Web Audio as a room plays it, sounds as earcons.ts renders it
// (the same samples at the chosen volume), loads nothing over the network and
// breaks nothing of the site's CSP.
import { expect, test } from '@playwright/test';

test('plays every radio earcon through Web Audio as it is rendered, fetching nothing', async ({
	page
}, info) => {
	const requests: string[] = [];
	await page.goto('/');
	await expect(page.locator('body')).toHaveAttribute('data-check', 'ready');
	page.on('request', (request) => requests.push(request.url()));
	const reports = await page.evaluate(() => window.check.earcons(0.5));
	console.log(`[earcons] ${info.project.name}: ${JSON.stringify(reports)}`);
	expect(reports.map((report) => report.cue)).toEqual([
		'key',
		'roger',
		'busy',
		'join',
		'leave',
		'hand',
		'knock'
	]);
	for (const report of reports) {
		expect(report.peak).toBeGreaterThan(0.05);
		expect(report.peak).toBeLessThanOrEqual(0.4 + 1e-3);
		// Float32 arithmetic in the engine's gain node: the samples are the ones rendered.
		expect(report.difference).toBeLessThan(1e-4);
	}
	expect(requests).toEqual([]);
	// Off, and at volume 0, a cue makes no sound at all.
	const silent = await page.evaluate(() => window.check.earcons(0));
	expect(silent.every((report) => report.peak === 0)).toBe(true);
});
