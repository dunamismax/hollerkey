import { defineConfig } from '@playwright/test';

// The browsers' side of the app's voice cross-play (P5.6a): e2e/app-voice.crossplay.ts,
// run by ios/voice-crossplay.sh beside the app's UI test in the Simulator, never by
// `pnpm e2e`. The test starts the site and launches its three browsers itself.
export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.crossplay.ts',
	outputDir: 'test-results-crossplay',
	forbidOnly: !!process.env.CI,
	retries: 0,
	workers: 1,
	reporter: 'list',
	use: { trace: 'off' }
});
