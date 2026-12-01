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
		__heard: ServerMessage[];
		__socket: WebSocket;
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
		window.__heard = heard;
		window.__socket = socket;
		return made;
	});
}

const say = (page: Page, message: unknown) =>
	page.evaluate((text) => window.__socket.send(text), JSON.stringify(message));

/** The room as the host last heard it. */
const seen = (page: Page) =>
	page.evaluate(
		() =>
			(
				window.__heard.filter((message) => message.type === 'room').at(-1) as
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
