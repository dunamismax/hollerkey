import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, noOverflow, test } from './fixtures.ts';
import { canRenderAudio } from '../voice/check/browsers.ts';
import { MICROPHONE } from './voice-people.ts';

// /settings (P3.4): voice's settings as this browser keeps them, a microphone
// check on the meter (a tone made in the page stands in for the microphone),
// the keys, and Burn Identity behind its confirmation. Nothing is sent but the
// session and the burn.

// Firefox knows no `microphone` permission (it is allowed through its launch
// settings, and the tone stands in for the device anyway).
test.use({
	permissions: async ({ browserName }, use) => use(browserName === 'firefox' ? [] : ['microphone'])
});

// The tone, leaving the stored settings alone: this test keeps its own.
const TONE = MICROPHONE.replace(/\ttry \{ localStorage[^\n]*\n/, '');

test('keeps voice settings in this browser, checks the microphone, and burns the identity', async ({
	page,
	browserName,
	cspViolations
}) => {
	expect(TONE).not.toContain('localStorage');
	await page.addInitScript(TONE);
	const sent: string[] = [];
	page.on('request', (request) =>
		sent.push(`${request.method()} ${new URL(request.url()).pathname}`)
	);
	await page.goto('/');
	await page.getByRole('link', { name: 'Settings' }).click();
	await expect(page).toHaveURL(/\/settings$/);
	await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
	const callsign = page.getByTestId('callsign');
	await expect(callsign).not.toHaveText('· · ·');
	const before = (await callsign.textContent())?.trim();

	// Each choice is kept at once, and is there after a reload. RNNoise off:
	// it takes a steady tone for noise.
	await page.getByTestId('setting-denoise').uncheck();
	await page.getByTestId('setting-preset').selectOption('low');
	await page.getByTestId('setting-spatial').uncheck();
	await page.getByTestId('setting-gate').check();
	await page.getByTestId('setting-sensitivity').fill('80');
	await expect(page.getByTestId('setting-sensitivity-value')).toHaveText('80%');
	await page.getByTestId('setting-earcon-volume').fill('30');
	await page.getByTestId('setting-toggle').click();
	await page.reload();
	await expect(page.getByTestId('setting-preset')).toHaveValue('low');
	await expect(page.getByTestId('setting-spatial')).not.toBeChecked();
	await expect(page.getByTestId('setting-gate')).toBeChecked();
	await expect(page.getByTestId('setting-sensitivity-value')).toHaveText('80%');
	await expect(page.getByTestId('setting-earcon-volume-value')).toHaveText('30%');
	await expect(page.getByTestId('setting-toggle')).toHaveAttribute('aria-pressed', 'true');
	const kept = await page.evaluate(() =>
		JSON.parse(localStorage.getItem('hollerkey.voice') ?? '{}')
	);
	expect(kept).toMatchObject({
		preset: 'low',
		spatial: false,
		gate: true,
		sensitivity: 0.8,
		earconVolume: 0.3,
		talkKey: 'toggle',
		denoise: false
	});
	await page.getByTestId('setting-gate').uncheck();
	await page.getByTestId('setting-beep').click();

	// The microphone check: the tone lights the meter; heard back on request;
	// stopped. Firefox with no sound device (Linux CI) never starts the tone's
	// AudioContext, so there is nothing for the meter to show.
	if (canRenderAudio(browserName)) await micCheck(page);

	await expect(page.getByTestId('shortcuts')).toContainText('Space or V, held');
	await noOverflow(page);
	const found = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
		.analyze();
	expect(found.violations).toEqual([]);

	// Burn Identity asks first, then erases this guest and makes a new one.
	await page.getByRole('button', { name: 'Burn identity' }).click();
	await expect(page.getByRole('group', { name: 'Burn identity' })).toBeVisible();
	await page.getByRole('button', { name: 'Keep it' }).click();
	await expect(page.getByRole('group', { name: 'Burn identity' })).toBeHidden();
	await page.getByRole('button', { name: 'Burn identity' }).click();
	await page.getByRole('button', { name: 'Burn it' }).click();
	await expect(page.getByRole('status')).toContainText('Your identity is burned');
	await expect(callsign).not.toHaveText(before ?? '');
	// The settings stayed in this browser, and none of them was sent.
	expect(sent.filter((line) => line.startsWith('DELETE'))).toEqual(['DELETE /api/guest']);
	expect(
		sent.filter(
			(line) =>
				!/^(GET|POST|DELETE) \/(api\/session|api\/guest|settings|_app\/|favicon|icons\/)/.test(
					line
				) && !line.startsWith('GET /')
		)
	).toEqual([]);
	expect(cspViolations).toEqual([]);
});

async function micCheck(page: Page): Promise<void> {
	await page.getByTestId('mic-start').click();
	await expect(page.getByTestId('mic-check')).toHaveAttribute('data-checking', 'true');
	await expect
		.poll(async () => Number(await page.getByTestId('mic-level').getAttribute('data-level')), {
			timeout: 10_000
		})
		.toBeGreaterThan(4);
	await page.getByTestId('mic-hear').check();
	await expect(page.getByTestId('mic-hear')).toBeChecked();
	await page.getByTestId('mic-stop').click();
	await expect(page.getByTestId('mic-check')).toHaveAttribute('data-checking', 'false');
	await expect(page.getByTestId('mic-hear')).toBeDisabled();
}
