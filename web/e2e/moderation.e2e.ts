import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { CreateRoomResponse, RoomState, ServerMessage } from '../src/lib/protocol-v1.ts';
import { expect, test } from './fixtures.ts';

// Moderation from real pages (P2.4): a host on a raw room socket in one
// browser, and a guest on the room's page in another. The guest knocks and
// waits outside the room until the host lets them in; the host's mute all and
// unmute asked reach the page as notices; a kick puts them out and keeps them
// out; a second knock is turned down. The host's own screen is P3.3's.

declare global {
	interface Window {
		__hostHeard: ServerMessage[];
		__hostSocket: WebSocket;
	}
}

const axe = async (page: Page) =>
	(
		await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze()
	).violations;

/** The host: a guest of the page's own, a meeting with its lobby on, and the room socket in it. */
async function host(page: Page): Promise<CreateRoomResponse> {
	await page.goto('/style');
	return page.evaluate(async () => {
		await fetch('/api/session', { method: 'POST' });
		const made = (await (
			await fetch('/api/rooms', {
				method: 'POST',
				body: JSON.stringify({ mode: 'meeting', persistent: false, lobby: true })
			})
		).json()) as CreateRoomResponse;
		const heard: ServerMessage[] = [];
		const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws`);
		socket.addEventListener('message', (event) =>
			heard.push(JSON.parse(String(event.data)) as ServerMessage)
		);
		await new Promise((resolve, reject) => {
			socket.addEventListener('open', resolve);
			socket.addEventListener('error', reject);
		});
		socket.send(JSON.stringify({ type: 'hello', protocol: 1 }));
		socket.send(JSON.stringify({ type: 'join', room: made.room.id, invite: null }));
		window.__hostHeard = heard;
		window.__hostSocket = socket;
		return made;
	});
}

const say = (page: Page, message: unknown) =>
	page.evaluate((text) => window.__hostSocket.send(text), JSON.stringify(message));

/** The room as the host last heard it. */
const seen = (page: Page) =>
	page.evaluate(
		() =>
			(
				window.__hostHeard.filter((message) => message.type === 'room').at(-1) as
					{ room: RoomState } | undefined
			)?.room ?? null
	);

test('a knock waits for the host, mute all and an unmute asked reach the page, and a kick keeps them out', async ({
	page,
	browser,
	baseURL,
	cspViolations
}) => {
	const made = await host(page);
	const room = made.room.id;
	await expect.poll(async () => (await seen(page))?.members.length).toBe(1);

	const context = await browser.newContext({ baseURL });
	const guest = await context.newPage();
	await guest.goto(made.invite.path);
	await expect(guest.getByTestId('waiting')).toHaveText('Waiting for the host to let you in…');
	expect(await axe(guest)).toEqual([]);
	await expect.poll(async () => (await seen(page))?.waiting.length).toBe(1);
	const knocked = (await seen(page))?.waiting[0];
	await say(page, { type: 'lobby.admit', room, ref: knocked?.ref });
	await expect(guest.getByTestId('waiting')).toBeHidden();
	await expect(guest.getByTestId('callout')).toBeVisible();
	await expect.poll(async () => (await seen(page))?.members.length).toBe(2);
	const member = (await seen(page))?.members[1].member;

	await say(page, { type: 'mute.all', room });
	await expect(guest.getByTestId('host-note')).toHaveText('The host muted everyone.');
	await say(page, { type: 'unmute.ask', room, member });
	await expect(guest.getByTestId('host-note')).toHaveText(
		'The host asks you to unmute. Your microphone stays off until you turn it on.'
	);

	await say(page, { type: 'member.kick', room, member });
	await expect(guest.getByRole('alert')).toHaveText('The host removed you from this room.');
	await expect.poll(async () => (await seen(page))?.members.length).toBe(1);
	// A reload tries the room's id, then the link: both keep them out.
	await guest.reload();
	await expect(guest.getByRole('alert')).toHaveText('The host removed you from this room.');

	// Someone else knocks and is turned down.
	const other = await (await browser.newContext({ baseURL })).newPage();
	await other.goto(made.invite.path);
	await expect(other.getByTestId('waiting')).toBeVisible();
	await expect.poll(async () => (await seen(page))?.waiting.length).toBe(1);
	await say(page, { type: 'lobby.decline', room, ref: (await seen(page))?.waiting[0].ref });
	await expect(other.getByRole('alert')).toHaveText('The host did not let you in.');
	expect(await axe(other)).toEqual([]);
	await other.context().close();
	await context.close();
	expect(cspViolations).toEqual([]);
});

/** A guest on a raw room socket in its own browser, who joins through `invite`. */
async function rawGuest(page: Page, invite: string): Promise<string> {
	await page.goto('/style');
	return page.evaluate(async (invite) => {
		const made = (await (await fetch('/api/session', { method: 'POST' })).json()) as {
			ref: string;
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
		socket.send(JSON.stringify({ type: 'hello', protocol: 1 }));
		socket.send(JSON.stringify({ type: 'join', room: null, invite }));
		window.__hostHeard = heard;
		window.__hostSocket = socket;
		return made.ref;
	}, invite);
}

test('the host’s page admits a knock, sees hands, locks, switches mode, makes a new link, and removes someone', async ({
	page,
	browser,
	baseURL,
	cspViolations
}) => {
	// The host makes a meeting with its lobby on, and opens its link as the console would.
	await page.goto('/style');
	const made = await page.evaluate(async () => {
		await fetch('/api/session', { method: 'POST' });
		return (await (
			await fetch('/api/rooms', {
				method: 'POST',
				body: JSON.stringify({ mode: 'meeting', persistent: false, lobby: true })
			})
		).json()) as CreateRoomResponse;
	});
	await page.goto(made.invite.path);
	await expect(page.getByTestId('host-toggle')).toBeVisible();

	const context = await browser.newContext({ baseURL });
	const guest = await context.newPage();
	await rawGuest(guest, made.invite.code);
	await expect(page.getByTestId('host-waiting')).toHaveText('1');
	await page.getByTestId('host-toggle').click();
	const sheet = page.getByTestId('host-sheet');
	await expect(sheet.getByTestId('waiting-guest')).toHaveCount(1);
	expect(await axe(page)).toEqual([]);
	await sheet.getByTestId('admit').click();
	await expect(page.getByTestId('member')).toHaveCount(2);
	await expect(sheet.getByTestId('waiting-guest')).toHaveCount(0);

	// The guest raises a hand: the strip and the sheet show it, first in line.
	await say(guest, { type: 'hand.raise', room: made.room.id });
	await expect(page.getByTestId('member-hand')).toHaveText('Hand 1');
	await expect(sheet.getByTestId('hand')).toHaveCount(1);

	await sheet.getByTestId('lock').click();
	await expect(sheet.getByTestId('lock')).toHaveAttribute('aria-pressed', 'true');
	await sheet.getByTestId('mode-walkie_talkie').click();
	await expect(sheet.getByTestId('mode-walkie_talkie')).toHaveAttribute('aria-pressed', 'true');
	// Host Floor Controls (P5B.2): switch turn timer, toggle Open PTT / Floor Control, and Priority Break-In.
	await expect(sheet.getByTestId('floor-single')).toHaveAttribute('aria-pressed', 'true');
	await sheet.getByTestId('floor-seconds-30').click();
	await expect(sheet.getByTestId('floor-seconds-30')).toHaveAttribute('aria-pressed', 'true');
	await sheet.getByTestId('floor-open').click();
	await expect(sheet.getByTestId('floor-open')).toHaveAttribute('aria-pressed', 'true');
	await sheet.getByTestId('floor-single').click();
	await expect(sheet.getByTestId('floor-single')).toHaveAttribute('aria-pressed', 'true');
	// Guest takes the floor; host uses Priority Break-In to take it from them.
	await say(guest, { type: 'floor.claim', room: made.room.id });
	await expect(sheet.getByTestId('floor-break-in')).toBeVisible();
	await sheet.getByTestId('floor-break-in').click();
	await expect(sheet.getByTestId('host-said')).toContainText('Took the floor from');
	await sheet.getByTestId('rotate').click();
	await expect(sheet.getByTestId('host-said')).toContainText('A new link is made');
	await sheet.getByTestId('host-close').click();
	await page.getByTestId('invite-toggle').click();
	await expect(page.getByTestId('invite-link')).not.toContainText(made.invite.code);
	await page.getByRole('button', { name: 'Close' }).click();

	// The guest's sheet: their hand, a block and a report, then removing them.
	await page.getByTestId('member-open').click();
	const person = page.getByTestId('person-sheet');
	await expect(person).toContainText('Hand raised, first in line.');
	expect(await axe(page)).toEqual([]);
	await person.getByTestId('person-block').click();
	await expect(person.getByTestId('person-block')).toHaveText('Unblock');
	await person.getByTestId('person-block').click();
	await expect(person.getByTestId('person-block')).toHaveText('Block');
	await person.getByTestId('person-report').click();
	await person.getByTestId('person-report-confirm').click();
	await expect(person.getByTestId('person-said')).toHaveText('Reported. Thank you.');
	await person.getByTestId('person-lower-hand').click();
	await expect(page.getByTestId('member-hand')).toHaveCount(0);
	await person.getByTestId('person-kick').click();
	await person.getByTestId('person-kick-confirm').click();
	await expect(person).toBeHidden();
	await expect(page.getByTestId('member')).toHaveCount(1);
	await expect
		.poll(() => guest.evaluate(() => window.__hostHeard.at(-1)))
		.toEqual({ type: 'left', room: made.room.id, reason: 'kicked' });
	await context.close();
	expect(cspViolations).toEqual([]);
});
