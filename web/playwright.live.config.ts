import { defineConfig, devices } from '@playwright/test';

// Checks a deployed site (https://hollerkey.com by default, or LIVE_URL):
// `pnpm e2e:live`. It makes one guest there and burns it again, so it leaves
// no row behind; run it against a deployment you are checking (P0.4).
// LIVE_IGNORE_HTTPS_ERRORS=1 accepts a certificate the browser does not trust,
// for a self-hosted kit tried on `localhost` with Caddy's own (P6.1).
export default defineConfig({
	testDir: 'e2e',
	outputDir: 'test-results-live',
	testMatch: '**/*.live.ts',
	forbidOnly: !!process.env.CI,
	timeout: 120_000,
	workers: 1,
	reporter: 'list',
	use: {
		baseURL: process.env.LIVE_URL ?? 'https://hollerkey.com',
		ignoreHTTPSErrors: process.env.LIVE_IGNORE_HTTPS_ERRORS === '1',
		trace: { mode: 'retain-on-failure', screenshots: false }
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }
		},
		{
			name: 'webkit-phone',
			use: { ...devices['Desktop Safari'], viewport: { width: 375, height: 812 }, hasTouch: true }
		}
	]
});
