import { expect, test, type Page } from '@playwright/test';
import {
	callsignOf,
	joinVoice,
	memberRow,
	newChannel,
	person,
	sameCode,
	violations
} from './voice-people.ts';

// Live end-to-end encrypted voice on a deployed site (P3.2): two people open a
// Walkie-Talkie channel through the room page, read the same four-word safety
// code, and hear each other over the voice service's media port (UDP or TCP
// 3479 on hollerkey.com, behind Caddy's `/voice`): a tone keyed on one page
// lights its speaker's ring on the other, from audio the other decrypted. Both
// leave and burn their identities, so the check leaves no row behind (the
// channel is ephemeral and writes none).
//
// Chromium only: its microphone is a tone made in the page.

test.skip(({ browserName }) => browserName !== 'chromium', 'live voice: Chromium');
test.use({ launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } });

async function hold(page: Page): Promise<void> {
	const box = (await page.getByTestId('talk-key').boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
}

test('two browsers talk on a Walkie-Talkie channel over live E2EE voice', async ({
	browser,
	baseURL
}) => {
	const alice = await person(browser);
	const bob = await person(browser);
	try {
		const link = await newChannel(alice.page, baseURL!);
		await bob.page.goto(link);
		await expect(bob.page.getByTestId('member')).toHaveCount(2);
		await joinVoice(alice.page);
		await joinVoice(bob.page);
		expect((await sameCode(alice.page, bob.page)).split(' ')).toHaveLength(4);
		const aliceName = await callsignOf(alice.page);
		const bobName = await callsignOf(bob.page);

		await hold(alice.page);
		await expect(alice.page.locator('main')).toHaveAttribute('data-talk', 'transmitting');
		await expect(memberRow(bob.page, aliceName)).toHaveAttribute('data-speaking', 'true', {
			timeout: 20_000
		});
		await alice.page.mouse.up();
		await expect(bob.page.getByTestId('callout')).toHaveText('Channel clear.');

		await hold(bob.page);
		await expect(memberRow(alice.page, bobName)).toHaveAttribute('data-speaking', 'true', {
			timeout: 20_000
		});
		await bob.page.mouse.up();

		expect(await violations(alice.page)).toEqual([]);
		expect(await violations(bob.page)).toEqual([]);
	} finally {
		for (const { page, context } of [alice, bob]) {
			await page
				.evaluate(async () => (await fetch('/api/guest', { method: 'DELETE' })).status)
				.catch(() => null);
			await context.close();
		}
	}
});
