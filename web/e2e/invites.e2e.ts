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
	const consoleDial = page.getByRole('region', { name: 'Channel dial' });
	await consoleDial.getByRole('button', { name: 'Edit' }).click();
	// Rename locally on this device alone (P5B.1, D-1).
	await consoleDial.getByTestId('preset-rename').click();
	await consoleDial.getByTestId('preset-rename-field').fill('Trail Crew');
	await consoleDial.getByTestId('preset-rename-save').click();
	await expect(consoleDial.getByTestId('preset')).toContainText('Trail Crew');
	await page.getByRole('button', { name: /^Forget CH 1/ }).click();
	await expect(page.getByRole('region', { name: 'Channel dial' })).toBeHidden();
	// Neither the dial, its local nickname, nor the secret ever left the browser.
	expect(
		sent.filter(
			(line) => line.includes(secret) || line.includes('presets') || line.includes('Trail Crew')
		)
	).toEqual([]);
});

test('the Invite Sheet: with or without the Room Secret, a one-time link, Share, a new link, and the dial from a room', async ({
	page,
	browser,
	baseURL,
	cspViolations
}) => {
	// The system's share sheet, as a phone's browser has it: what it was given is kept.
	await page.addInitScript(() => {
		const shared: ShareData[] = [];
		Object.assign(window, { shared });
		Object.defineProperty(navigator, 'share', {
			configurable: true,
			value: async (data: ShareData) => void shared.push(data)
		});
	});
	await ready(page);
	await page.getByRole('button', { name: 'Room options' }).click();
	await page.getByRole('button', { name: 'Lock with a secret' }).click();
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]{16}#k=/);
	const link = page.url();
	const bare = link.split('#')[0];

	await page.getByTestId('invite-toggle').click();
	const sheet = page.getByRole('region', { name: 'Invite' });
	await expect(page.getByTestId('invite-link')).toHaveText(link);
	// Without the secret: the text and the QR code both leave the fragment out.
	await page.getByTestId('invite-with-secret').uncheck();
	await expect(page.getByTestId('invite-link')).toHaveText(bare);
	expect(await scan(page)).toBe(bare);
	await expect(sheet.getByText('leaves out the Room Secret')).toBeVisible();
	await page.getByTestId('invite-with-secret').check();
	expect(await scan(page)).toBe(link);

	// Share hands the system the link as shown.
	await page.getByTestId('invite-share').click();
	expect(await page.evaluate(() => (window as unknown as { shared: ShareData[] }).shared)).toEqual([
		{ title: 'HollerKey', url: link }
	]);

	// A one-time link: a new code, the secret kept, and its limit in words.
	await page.getByTestId('invite-uses').selectOption('1');
	await page.getByTestId('invite-lifetime').selectOption('900');
	await page.getByTestId('invite-make').click();
	await expect(page.getByTestId('invite-made')).toContainText(
		'It lets one person in and stops working at'
	);
	const once = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';
	expect(once).toMatch(/\/r\/[A-Za-z0-9_-]{16}#k=/);
	expect(once.split('#')[0]).not.toBe(bare);
	expect(new URL(once).hash).toBe(new URL(link).hash);
	expect(await scan(page)).toBe(once);
	await noOverflow(page);
	expect(await axe(page)).toEqual([]);

	// It lets one person in, and nobody after.
	const first = await browser.newContext({ baseURL });
	const firstPage = await first.newPage();
	await firstPage.goto(once);
	await expect(firstPage.getByTestId('member')).toHaveCount(2);
	const second = await browser.newContext({ baseURL });
	const secondPage = await second.newPage();
	await secondPage.goto(once);
	await expect(secondPage.getByRole('alert')).toBeVisible();
	await expect(secondPage.getByTestId('member')).toHaveCount(0);
	await expect(page.getByTestId('member')).toHaveCount(2);

	// The host's new link retires the room's own.
	await page.getByTestId('save-preset').click();
	await expect(page.getByTestId('preset-saved')).toHaveText('Saved as CH 1.');
	await page.getByTestId('invite-rotate').click();
	await expect(page.getByTestId('preset-saved')).toContainText('A new link is made');
	const rotated = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';
	expect(rotated.split('#')[0]).not.toBe(bare);
	expect(new URL(rotated).hash).toBe(new URL(link).hash);
	await page.getByRole('button', { name: 'Close' }).click();

	// From another room, the dial tunes back to the saved one, and leaves this one.
	await page.getByRole('button', { name: 'Leave' }).click();
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]{16}$/);
	await page.getByTestId('dial-toggle').click();
	await expect(page.getByRole('region', { name: 'Channel dial' })).toBeVisible();
	expect(await axe(page)).toEqual([]);
	// The dial followed the room to the host's new link.
	await page.getByTestId('dial-preset').click();
	await expect(page).toHaveURL(rotated);
	await expect(page.getByText('Room Secret', { exact: true })).toBeVisible();
	await expect(page.getByTestId('dial-toggle')).toBeHidden();
	expect(cspViolations).toEqual([]);
	await first.close();
	await second.close();
});
