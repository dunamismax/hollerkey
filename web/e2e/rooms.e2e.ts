import type { Page } from '@playwright/test';
import type {
	CreateRoomResponse,
	ServerMessage,
	SessionResponse,
	VoiceGrantResponse
} from '../src/lib/protocol-v1.ts';
import { expect, test } from './fixtures.ts';

// Rooms (P2.1), driven from real pages: two guests in two browser contexts,
// each with the browser's own fetch, cookie jar and WebSocket, against the
// built Node server. Making a room, joining it by id and through its invite,
// Drop a Line ringing until it is answered, and burn on empty.

declare global {
	interface Window {
		__roomHeard: ServerMessage[];
		__roomSocket: WebSocket;
	}
}

/** Make a guest for the page and open its room socket. */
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
		window.__roomHeard = heard;
		window.__roomSocket = socket;
		return session;
	});
}

const say = (page: Page, message: unknown) =>
	page.evaluate((text) => window.__roomSocket.send(text), JSON.stringify(message));

const last = (page: Page) => page.evaluate(() => window.__roomHeard.at(-1));

async function make(page: Page, quick = false): Promise<CreateRoomResponse> {
	const made = await page.evaluate(async (quick) => {
		const response = quick
			? await fetch('/api/rooms/quick', { method: 'POST' })
			: await fetch('/api/rooms', {
					method: 'POST',
					body: JSON.stringify({ mode: 'walkie_talkie', persistent: false })
				});
		return { status: response.status, body: (await response.json()) as CreateRoomResponse };
	}, quick);
	expect(made.status).toBe(201);
	return made.body;
}

test('two guests meet in a room: one makes it, the other comes in through its invite', async ({
	page,
	browser,
	baseURL,
	cspViolations
}) => {
	const maker = await connect(page);
	const made = await make(page);
	expect(made.invite.path).toBe(`/r/${made.invite.code}`);
	await say(page, { type: 'join', room: made.room.id, invite: null });
	await expect
		.poll(() => last(page))
		.toMatchObject({ type: 'room', room: { id: made.room.id, members: [{ ref: maker.ref }] } });

	const context = await browser.newContext({ baseURL });
	const guestPage = await context.newPage();
	const guest = await connect(guestPage);
	await say(guestPage, { type: 'join', room: null, invite: made.invite.code });
	const both = [
		{ member: 0, ref: maker.ref, callsign: maker.callsign },
		{ member: 1, ref: guest.ref, callsign: guest.callsign }
	];
	for (const one of [page, guestPage]) {
		await expect
			.poll(() => last(one))
			.toEqual({ type: 'room', room: { ...made.room, host: 0, members: both } });
	}

	// A member's voice token; this server runs no voice service.
	const voice = await guestPage.evaluate(async (id) => {
		const response = await fetch(`/api/rooms/${id}/voice`, { method: 'POST' });
		return { status: response.status, body: (await response.json()) as VoiceGrantResponse };
	}, made.room.id);
	expect(voice).toEqual({
		status: 503,
		body: { detail: 'Voice is not available on this server.' }
	});

	// Both leave; the room burns with the last, and its invite opens nothing.
	await say(guestPage, { type: 'leave', room: made.room.id });
	await expect
		.poll(() => last(guestPage))
		.toEqual({ type: 'left', room: made.room.id, reason: 'left' });
	await expect.poll(() => last(page)).toMatchObject({ room: { members: [both[0]] } });
	await say(page, { type: 'leave', room: made.room.id });
	await expect.poll(() => last(page)).toMatchObject({ type: 'left' });
	await say(guestPage, { type: 'join', room: null, invite: made.invite.code });
	await expect.poll(() => last(guestPage)).toMatchObject({ type: 'error', code: 'not_found' });
	await context.close();
	expect(cspViolations).toEqual([]);
});

test('Drop a Line rings until the other person answers through its one-time link', async ({
	page,
	browser,
	baseURL
}) => {
	const caller = await connect(page);
	const made = await make(page, true);
	expect(made.room).toMatchObject({ direct: true, status: 'ringing', capacity: 2 });
	expect(made.invite.kind).toBe('one_time');
	await say(page, { type: 'join', room: made.room.id, invite: null });
	await expect.poll(() => last(page)).toMatchObject({ room: { status: 'ringing' } });

	const callee = await browser.newContext({ baseURL });
	const calleePage = await callee.newPage();
	const answered = await connect(calleePage);
	await say(calleePage, { type: 'join', room: null, invite: made.invite.code });
	await expect
		.poll(() => last(page))
		.toMatchObject({
			room: { status: 'open', members: [{ ref: caller.ref }, { ref: answered.ref }] }
		});

	// The link is spent: a third person gets nowhere.
	const third = await browser.newContext({ baseURL });
	const thirdPage = await third.newPage();
	await connect(thirdPage);
	await say(thirdPage, { type: 'join', room: null, invite: made.invite.code });
	await expect.poll(() => last(thirdPage)).toMatchObject({ type: 'error', code: 'not_found' });
	await callee.close();
	await third.close();
});

test('a reload comes back into the room by its id', async ({ page }) => {
	await connect(page);
	const made = await make(page);
	await say(page, { type: 'join', room: made.room.id, invite: null });
	await expect.poll(() => last(page)).toMatchObject({ type: 'room' });
	// The socket goes with the page; the room waits for the guest to come back.
	await connect(page);
	await say(page, { type: 'join', room: made.room.id, invite: null });
	await expect
		.poll(() => last(page))
		.toMatchObject({ type: 'room', room: { id: made.room.id, members: [{ member: 1 }] } });
});
