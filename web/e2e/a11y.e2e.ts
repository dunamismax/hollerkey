import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { ServerMessage } from '../src/lib/protocol-v1.ts';
import { PUBLIC_PAGES } from '../src/lib/site/pages.ts';
import { expect, test } from './fixtures.ts';

// Accessibility (P3.5): axe finds nothing serious or critical against WCAG 2.2
// AA on every page and in the room's sheets; a room is entered and worked from
// the keyboard alone (H the hand, I Invite, each sheet taking the keyboard and
// Escape giving it back to what opened it); and the room's events reach a
// screen reader in its log: who joined, who has the air, hands, who left.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe's serious and critical findings on the page as it stands, one line each. */
async function axe(page: Page): Promise<string[]> {
	// An entrance is judged where it lands, not on its way.
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => null))
		)
	);
	const result = await new AxeBuilder({ page }).withTags(WCAG).analyze();
	return result.violations
		.filter((v) => v.impact === 'serious' || v.impact === 'critical')
		.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

const expectClean = async (page: Page, what: string) => expect(await axe(page), what).toEqual([]);

/** Tab (Option-Tab in WebKit on a Mac, which otherwise skips buttons, as Safari does) until `target` has the keyboard. */
async function tabTo(page: Page, target: Locator, most = 60): Promise<void> {
	const key =
		page.context().browser()?.browserType().name() === 'webkit' && process.platform === 'darwin'
			? 'Alt+Tab'
			: 'Tab';
	for (let i = 0; i < most; i++) {
		if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
		await page.keyboard.press(key);
	}
	await expect(target).toBeFocused();
}

declare global {
	interface Window {
		__a11yHeard: ServerMessage[];
		__a11ySocket: WebSocket;
	}
}

/** A second guest on a raw room socket, in a browser context of its own, joined through the invite. */
async function guestOn(page: Page, invite: string): Promise<{ callsign: string; room: string }> {
	await page.goto('/style');
	return page.evaluate(async (invite) => {
		const session = (await (await fetch('/api/session', { method: 'POST' })).json()) as {
			callsign: string;
		};
		const heard: ServerMessage[] = [];
		const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws`);
		socket.addEventListener('message', (event) =>
			heard.push(JSON.parse(String(event.data)) as ServerMessage)
		);
		await new Promise((resolve, reject) => {
			socket.addEventListener('open', resolve);
			socket.addEventListener('error', reject);
		});
		window.__a11yHeard = heard;
		window.__a11ySocket = socket;
		socket.send(JSON.stringify({ type: 'hello', protocol: 1 }));
		socket.send(JSON.stringify({ type: 'join', room: null, invite }));
		const started = Date.now();
		while (!heard.some((m) => m.type === 'room') && Date.now() - started < 10_000) {
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		const room = heard.find((m) => m.type === 'room');
		if (room?.type !== 'room') throw new Error('not in the room');
		return { callsign: session.callsign, room: room.room.id };
	}, invite);
}

const send = (page: Page, message: unknown) =>
	page.evaluate((text) => window.__a11ySocket.send(text), JSON.stringify(message));

test('every page and the room’s sheets have no serious or critical issue', async ({ page }) => {
	test.setTimeout(90_000);
	for (const path of ['/', '/settings', '/style', '/offline', ...PUBLIC_PAGES.map((p) => p.path)]) {
		await page.goto(path);
		await page.waitForLoadState('networkidle');
		await expect(page.locator('h1, h2').first()).toBeVisible();
		await expectClean(page, path);
	}
	await page.goto('/');
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await expect(page).toHaveURL(/\/r\//);
	await expect(page.getByTestId('invite-toggle')).toBeVisible();
	await expectClean(page, 'a channel');
	for (const [toggle, sheet] of [
		['invite-toggle', 'invite-sheet'],
		['people-toggle', 'people-sheet'],
		['host-toggle', 'host-sheet']
	] as const) {
		await page.getByTestId(toggle).click();
		await expect(page.getByTestId(sheet)).toBeVisible();
		await expectClean(page, sheet);
		await page.keyboard.press('Escape');
		await expect(page.getByTestId(sheet)).toBeHidden();
	}
});

test('a room by the keyboard alone, and its events read out', async ({
	page,
	browser,
	baseURL,
	cspViolations
}) => {
	test.setTimeout(90_000);
	await page.goto('/');
	await tabTo(page, page.getByRole('button', { name: /New Walkie-Talkie/ }));
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/r\//);
	const invite = new URL(page.url()).pathname.split('/').at(-1) ?? '';
	const events = page.getByRole('log', { name: 'Room events' });
	// Out of voice (this site has no voice service) the hand shows in the strip.
	const hand = page.getByTestId('member-hand');
	await expect(page.getByTestId('invite-toggle')).toBeVisible();

	// I opens Invite, which takes the keyboard; Escape closes it.
	await page.keyboard.press('i');
	const inviteSheet = page.getByTestId('invite-sheet');
	await expect(inviteSheet).toBeVisible();
	await expect(inviteSheet).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(inviteSheet).toBeHidden();

	// A sheet opened from its button gives the keyboard back to it.
	const everyone = page.getByTestId('people-toggle');
	await tabTo(page, everyone);
	await page.keyboard.press('Enter');
	await expect(page.getByTestId('people-sheet')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('people-sheet')).toBeHidden();
	await expect(everyone).toBeFocused();
	// And so does its own Close.
	await page.keyboard.press('Enter');
	await expect(page.getByTestId('people-sheet')).toBeFocused();
	await tabTo(page, page.getByTestId('people-sheet').getByRole('button', { name: 'Close' }));
	await page.keyboard.press('Enter');
	await expect(page.getByTestId('people-sheet')).toBeHidden();
	await expect(everyone).toBeFocused();

	// H raises the hand and lowers it, and the log says so.
	await page.keyboard.press('h');
	await expect(hand).toHaveText('Hand 1');
	await expect(events).toContainText('Your hand is raised.');
	await page.keyboard.press('h');
	await expect(hand).toBeHidden();
	await expect(events).toContainText('Your hand is lowered.');

	// Someone joins, takes the air, lets it go and leaves: each is read out.
	const context = await browser.newContext({ baseURL });
	const other = await context.newPage();
	const guest = await guestOn(other, invite);
	await expect(events).toContainText(`${guest.callsign} joined.`);
	await send(other, { type: 'floor.claim', room: guest.room });
	await expect(events).toContainText(`${guest.callsign} is on the air.`);
	await send(other, { type: 'floor.release', room: guest.room });
	await expect(events).toContainText('The channel is clear.');
	await send(other, { type: 'hand.raise', room: guest.room });
	await expect(events).toContainText(`${guest.callsign} raised a hand.`);
	await send(other, { type: 'leave', room: guest.room });
	await expect(events).toContainText(`${guest.callsign} left.`);
	await context.close();

	await expectClean(page, 'the channel after it all');
	expect(cspViolations).toEqual([]);
});
