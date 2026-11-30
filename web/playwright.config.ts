import { defineConfig, devices } from '@playwright/test';

// Browser tests drive the production build (built once in global-setup)
// served by the Node server, one per worker; see e2e/server.ts.
const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 375, height: 812 }, hasTouch: true };

export default defineConfig({
	testDir: 'e2e',
	// Each Playwright config has its own output directory: Playwright empties
	// it at the start of a run, which would take another config's traces.
	outputDir: 'test-results',
	testMatch: '**/*.e2e.ts',
	// In order: build the site, then start the one server on the test database.
	globalSetup: ['./e2e/global-setup.ts', './e2e/database-setup.ts'],
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	timeout: 60_000,
	reporter: process.env.CI
		? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
		: 'list',
	// Traces keep their DOM snapshots but not the screencast, which slows every
	// WebKit action on CI's runners until tests run out of time.
	use: { trace: { mode: 'retain-on-failure', screenshots: false } },
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'], ...desktop } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'], ...desktop } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'], ...desktop } },
		{ name: 'chromium-phone', use: { ...devices['Desktop Chrome'], ...phone } },
		{ name: 'firefox-phone', use: { ...devices['Desktop Firefox'], ...phone } },
		{ name: 'webkit-phone', use: { ...devices['Desktop Safari'], ...phone } }
	]
});
