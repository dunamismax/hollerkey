import type { Page } from '@playwright/test';
import type { CreateRoomResponse, ServerMessage, SessionResponse } from '../src/lib/protocol-v1.ts';
import { expect, test } from './fixtures.ts';

// A Walkie-Talkie channel's floor (P2.3), driven from real pages: two guests
// in two browser contexts, each with the browser's own cookie jar and
// WebSocket, against the built Node server. One speaker at a time, the busy
// answer, the floor freed when its holder's socket goes, the host's timer.

declare global {
	interface Window {
		__floorHeard: ServerMessage[];
		__floorSocket: WebSocket;
	}
}

async function connect(page: Page): Promise<SessionResponse> {
	await page.goto('/style');
	return page.evaluate(async () => {
		const session = (await (
			await fetch('/api/session', { method: 'POST' })
		).json()) as SessionResponse;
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
		window.__floorHeard = heard;
		window.__floorSocket = socket;
		return session;
	});
}

const say = (page: Page, message: unknown) =>
	page.evaluate((text) => window.__floorSocket.send(text), JSON.stringify(message));

/** Every message of these types the page heard, in order. */
const heard = (page: Page, ...types: ServerMessage['type'][]) =>
	page.evaluate(
		(types) => window.__floorHeard.filter((message) => types.includes(message.type)),
		types
	);

/** The channel's floor as the page last heard it. */
const floorOf = (page: Page) =>
	page.evaluate(() => {
		for (const message of [...window.__floorHeard].reverse()) {
			if (message.type === 'floor.state') return message.floor;
			if (message.type === 'room') return message.room.floor;
		}
		return null;
	});

test('one speaker at a time: busy for the next, free when the holder’s socket goes, and the timer', async ({
	page,
	browser,
	baseURL,
	cspViolations
}) => {
	test.setTimeout(60_000);
	await connect(page);
	const made = await page.evaluate(async () => {
		const response = await fetch('/api/rooms', {
			method: 'POST',
			body: JSON.stringify({ mode: 'walkie_talkie', persistent: false })
		});
		return (await response.json()) as CreateRoomResponse;
	});
	const room = made.room.id;
	expect(made.room.floor).toEqual({ control: 'single', seconds: 60, holder: null, left_ms: null });
	await say(page, { type: 'join', room, invite: null });

	const context = await browser.newContext({ baseURL });
	const other = await context.newPage();
	await connect(other);
	await say(other, { type: 'join', room: null, invite: made.invite.code });
	await expect.poll(() => floorOf(other)).toMatchObject({ holder: null });

	// The maker keys up first; the other is told the channel is busy.
	await say(page, { type: 'floor.claim', room });
	await expect
		.poll(() => heard(page, 'floor.granted'))
		.toEqual([{ type: 'floor.granted', room, left_ms: 60_000 }]);
	await expect.poll(() => floorOf(other)).toMatchObject({ holder: 0 });
	await say(other, { type: 'floor.claim', room });
	await expect
		.poll(() => heard(other, 'floor.busy'))
		.toEqual([{ type: 'floor.busy', room, holder: 0 }]);

	// The holder's page loses its socket mid-transmission: the floor is free at once.
	await page.evaluate(() => window.__floorSocket.close());
	await expect.poll(() => floorOf(other)).toMatchObject({ holder: null });
	await expect
		.poll(() => heard(other, 'room'))
		.toContainEqual(expect.objectContaining({ room: expect.objectContaining({ host: 1 }) }));

	// The other is the host now: a 15-second timer, and a turn that runs it out.
	await say(other, { type: 'floor.policy', room, control: 'single', seconds: 15 });
	await expect.poll(() => floorOf(other)).toMatchObject({ seconds: 15 });
	await say(other, { type: 'floor.claim', room });
	await expect.poll(() => floorOf(other)).toMatchObject({ holder: 1 });
	const keyed = Date.now();
	await expect
		.poll(() => heard(other, 'floor.revoked'), { timeout: 25_000 })
		.toEqual([{ type: 'floor.revoked', room, reason: 'timeout' }]);
	const held = Date.now() - keyed;
	expect(held).toBeGreaterThan(14_000);
	expect(held).toBeLessThan(20_000);
	expect(await floorOf(other)).toMatchObject({ holder: null });
	await context.close();
	expect(cspViolations).toEqual([]);
});
