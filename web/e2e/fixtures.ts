import { test as base, expect, type Page } from '@playwright/test';
import { SiteServer } from './server.ts';

/** Records Content-Security-Policy violations; tests assert there are none. */
export const withCsp = base.extend<{ cspViolations: string[] }>({
	cspViolations: async ({ page }, use) => {
		const violations: string[] = [];
		await page.exposeFunction('__reportCsp', (text: string) => violations.push(text));
		await page.addInitScript(() => {
			document.addEventListener('securitypolicyviolation', (e) => {
				(window as unknown as { __reportCsp: (t: string) => void }).__reportCsp(
					`${e.violatedDirective} ${e.blockedURI}`
				);
			});
		});
		await use(violations);
	}
});

// One site (the Node server) per worker, on its own port, so projects run in parallel.
// 8900 and up: other projects' browser tests on this machine use the 8800s. A test
// that starts a server of its own takes a port from `sparePort`.
export const test = withCsp.extend<object, { server: SiteServer }>({
	server: [
		// eslint-disable-next-line no-empty-pattern
		async ({}, use, workerInfo) => {
			const server = new SiteServer(8900 + workerInfo.parallelIndex);
			await server.start();
			await use(server);
			await server.stop();
		},
		{ scope: 'worker', timeout: 90_000 }
	],
	baseURL: async ({ server }, use) => use(server.url)
});

export { expect };

/** A port for a server one test starts beside its worker's: 8950 and up, one per worker. */
export function sparePort(parallelIndex: number): number {
	return 8950 + parallelIndex;
}

export async function noOverflow(page: Page): Promise<void> {
	const widths = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
	expect(widths[0]).toBeLessThanOrEqual(widths[1]);
}
