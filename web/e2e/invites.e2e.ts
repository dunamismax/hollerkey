import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import jsQR from 'jsqr';
import { expect, noOverflow, test } from './fixtures.ts';

// Invites from real pages (P2.2): the room's link as a QR code drawn on the
// device, its Room Secret's fragment included and sent nowhere, read back by a
// QR decoder; a spoken channel code made in the room and typed into a second
// guest's console, which joins the room through it.

async function ready(page: Page): Promise<void> {
	await page.goto('/');
	await expect(page.getByText('On the air')).toBeVisible();
}

const axe = async (page: Page) =>
	(
		await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze()
	).violations;

/** What a camera would read off the page's QR code. */
async function scan(page: Page): Promise<string | undefined> {
	const qr = page.getByTestId('invite-qr');
	const size = Number(await qr.getAttribute('data-size'));
	const path = (await qr.locator('path').getAttribute('d')) ?? '';
	const scale = 6;
	const side = size * scale;
	const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
	for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
		for (let py = Number(y) * scale; py < (Number(y) + 1) * scale; py += 1) {
			for (let px = Number(x) * scale; px < (Number(x) + Number(w)) * scale; px += 1) {
				const at = (py * side + px) * 4;
				pixels[at] = pixels[at + 1] = pixels[at + 2] = 0;
			}
		}
	}
	return jsQR(pixels, side, side)?.data;
}

test('invites by a QR code drawn on the page and by a spoken channel code', async ({
	page,
	browser,
	baseURL,
	cspViolations
}) => {
	const sent: string[] = [];
	page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
	page.on('websocket', (socket) =>
		socket.on('framesent', (frame) => sent.push(String(frame.payload)))
	);
	await ready(page);
	await page.getByRole('button', { name: 'Room options' }).click();
	await page.getByRole('button', { name: 'Lock with a secret' }).click();
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]{16}#k=[A-Za-z0-9_-]{22}$/);
	const link = page.url();
	const secret = new URL(link).hash.slice('#k='.length);

	// The QR code holds the whole link, its fragment too.
	await page.getByTestId('invite-toggle').click();
	await expect(page.getByRole('region', { name: 'Invite' })).toBeVisible();
	await expect(page.getByTestId('invite-qr')).toBeVisible();
	expect(await scan(page)).toBe(link);
	await expect(page.getByTestId('invite-link')).toHaveText(link);

	// A channel code, made by the server and shown once.
	await page.getByTestId('make-spoken').click();
	const spoken = page.getByTestId('spoken-code');
	await expect(spoken).toHaveText(/^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);
	const code = (await spoken.textContent())?.trim() ?? '';
	await expect(page.getByText('It does not carry the Room Secret')).toBeVisible();
	await noOverflow(page);
	expect(await axe(page)).toEqual([]);

	// A second guest types it into the console, as heard: lower case, a space for the hyphen.
	const context = await browser.newContext({ baseURL });
	const other = await context.newPage();
	await ready(other);
	await other.getByTestId('channel-code').fill(code.toLowerCase().replace('-', ' '));
	await other.getByRole('button', { name: 'Join', exact: true }).click();
	await expect(other).toHaveURL(new RegExp(`/r/${code}$`));
	await expect(other.getByRole('region', { name: 'Members' }).getByRole('listitem')).toHaveCount(2);
	await expect(page.getByRole('region', { name: 'Members' }).getByRole('listitem')).toHaveCount(2);

	// The Room Secret never left the first browser.
	expect(sent.filter((line) => line.includes(secret))).toEqual([]);
	await page.getByRole('button', { name: 'Close' }).click();
	await expect(page.getByRole('region', { name: 'Invite' })).toBeHidden();
	expect(cspViolations).toEqual([]);
	await context.close();
});

test('joins by a pasted link from the console, and refuses what is no code', async ({
	page,
	browser,
	baseURL
}) => {
	await ready(page);
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]{16}$/);
	const link = page.url();

	const context = await browser.newContext({ baseURL });
	const other = await context.newPage();
	await ready(other);
	await other.getByTestId('channel-code').fill('K0QM-4TZX');
	await other.getByRole('button', { name: 'Join', exact: true }).click();
	await expect(other.getByRole('status')).toContainText('That is not a channel code or a link');
	await expect(other).toHaveURL(/\/$/);
	await other.getByTestId('channel-code').fill(link);
	await other.getByRole('button', { name: 'Join', exact: true }).click();
	await expect(other).toHaveURL(link);
	await expect(other.getByRole('region', { name: 'Members' }).getByRole('listitem')).toHaveCount(2);
	await context.close();
});

test('saves a channel to the dial in this browser alone, tunes to it, and forgets it', async ({
	page
}) => {
	const sent: string[] = [];
	page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
	page.on('websocket', (socket) =>
		socket.on('framesent', (frame) => sent.push(String(frame.payload)))
	);
	await ready(page);
	await expect(page.getByRole('region', { name: 'Channel dial' })).toBeHidden();
	await page.getByRole('button', { name: 'Room options' }).click();
	await page.getByRole('button', { name: 'Persistent' }).click();
	await page.getByRole('button', { name: 'Lock with a secret' }).click();
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]{16}#k=/);
	const link = page.url();
	const secret = new URL(link).hash.slice('#k='.length);
	const name = (await page.getByRole('heading', { level: 1 }).textContent())?.trim() ?? '';
	await page.getByTestId('invite-toggle').click();
	await page.getByTestId('save-preset').click();
	await expect(page.getByTestId('preset-saved')).toHaveText('Saved as CH 1.');
	// Saving it again keeps one position.
	await page.getByTestId('save-preset').click();
	await expect(page.getByTestId('preset-saved')).toHaveText('Saved as CH 1.');

	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	const dial = page.getByRole('region', { name: 'Channel dial' });
	await expect(dial.getByTestId('preset')).toHaveCount(1);
	await expect(dial.getByTestId('preset')).toContainText('CH 1');
	await expect(dial.getByTestId('preset')).toContainText(name);
	await expect(dial.getByText('CH 8 · empty')).toBeVisible();
	await noOverflow(page);
	expect(await axe(page)).toEqual([]);
	const kept = await page.evaluate(() => localStorage.getItem('hollerkey.presets.v1'));
	expect(kept).toContain(secret);

	// Tuning to it opens the channel, its secret with it.
	await dial.getByTestId('preset').click();
	await expect(page).toHaveURL(link);
	await expect(page.getByText('Room Secret', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Leave' }).click();
	await page
		.getByRole('region', { name: 'Channel dial' })
		.getByRole('button', { name: 'Edit' })
		.click();
	await page.getByRole('button', { name: /^Forget CH 1/ }).click();
	await expect(page.getByRole('region', { name: 'Channel dial' })).toBeHidden();
	// Neither the dial nor the secret ever left the browser.
	expect(sent.filter((line) => line.includes(secret) || line.includes('presets'))).toEqual([]);
});
