// The room server (P2.1): making rooms, joining and leaving them on the
// socket, Drop a Line, burn on empty, persistent channels, and what the voice
// service is told.
import { describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { publicRef } from '../api/auth.ts';
import { DEFAULT_LIMITS } from '../api/limits.ts';
import { readToken, voiceKey } from '../voice/tokens.ts';
import { NOT_FOUND_MESSAGE, TOO_MANY_ROOMS_MESSAGE } from './rooms.ts';
import { ROOM_CAPACITY } from './room.ts';
import { Client, guestOf, makeRoom, secret, send, setup } from './rooms.testing.ts';
import { CHANNEL_SECONDS, MemoryRoomStore } from './store.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A guest with an open socket. */
async function person(s: ReturnType<typeof setup>) {
	const { guest, cookie } = await guestOf(s.site);
	const client = await new Client(s.sockets, cookie).open();
	return { guest, cookie, client, ref: publicRef(guest.guestId) };
}

describe('making a room', () => {
	it.each(['walkie_talkie', 'call', 'meeting'] as const)(
		'makes an ephemeral %s room with a permanent invite, which its maker joins by id',
		async (mode) => {
			const s = setup();
			const maker = await person(s);
			const made = await makeRoom(s.api, maker.cookie, { mode, persistent: false });
			expect(made.room).toMatchObject({
				mode,
				persistent: false,
				direct: false,
				status: 'open',
				capacity: ROOM_CAPACITY,
				expires_at: null,
				members: []
			});
			expect(made.room.id).toMatch(/^r_[A-Za-z0-9_-]{16}$/);
			expect(made.room.name).toMatch(/^Channel [A-Z][a-z]+ [1-9][0-9]$/);
			expect(made.invite).toEqual({
				code: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/),
				path: `/r/${made.invite.code}`,
				kind: 'permanent'
			});

			await maker.client.join({ room: made.room.id });
			expect(maker.client.last).toEqual({
				type: 'room',
				room: {
					...made.room,
					members: [{ member: 0, ref: maker.ref, callsign: maker.guest.callsign }]
				}
			});
		}
	);

	it('refuses a mode it does not know, a field too many, and a guest without a session', async () => {
		const s = setup();
		const { cookie } = await guestOf(s.site);
		const bad = await send(s.api, 'POST', '/api/rooms', cookie, { mode: 'karaoke' });
		expect(bad.status).toBe(400);
		expect(await bad.json()).toEqual({
			detail: 'Invalid request: mode: must be "walkie_talkie", "call" or "meeting"'
		});
		const extra = await send(s.api, 'POST', '/api/rooms', cookie, { mode: 'call', name: 'Ours' });
		expect(extra.status).toBe(400);
		expect((await send(s.api, 'POST', '/api/rooms', null, { mode: 'call' })).status).toBe(401);
		expect((await send(s.api, 'POST', '/api/rooms/quick', null)).status).toBe(401);
		expect(s.rooms.size).toBe(0);
	});

	it('limits how many rooms one guest makes', async () => {
		const s = setup({ limits: DEFAULT_LIMITS });
		const { cookie } = await guestOf(s.site);
		for (let made = 0; made < DEFAULT_LIMITS.newRoomBurst; made += 1) {
			await makeRoom(s.api, cookie);
		}
		const refused = await send(s.api, 'POST', '/api/rooms/quick', cookie);
		expect(refused.status).toBe(429);
		expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
		// Another guest is not held back by the first.
		const other = await guestOf(s.site);
		await makeRoom(s.api, other.cookie);
	});

	it('answers 503 when the server holds as many rooms as it can', async () => {
		const s = setup({ rooms: { maxRooms: 2 } });
		const { cookie } = await guestOf(s.site);
		await makeRoom(s.api, cookie);
		await makeRoom(s.api, cookie);
		expect((await send(s.api, 'POST', '/api/rooms/quick', cookie)).status).toBe(503);
	});

	it('closes a room nobody joins', async () => {
		const s = setup({ rooms: { unjoinedMs: 20 } });
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		expect(s.rooms.size).toBe(1);
		await sleep(60);
		expect(s.rooms.size).toBe(0);
		await maker.client.join({ invite: made.invite.code });
		expect(maker.client.last).toEqual({
			type: 'error',
			code: 'not_found',
			message: NOT_FOUND_MESSAGE
		});
	});
});

describe('joining and leaving', () => {
	it('lets people in through the invite, and tells everyone in the room each change', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie, { mode: 'meeting', persistent: false });
		await maker.client.join({ room: made.room.id });
		const second = await person(s);
		await second.client.join({ invite: made.invite.code });
		const third = await person(s);
		await third.client.join({ invite: made.invite.code });

		const members = [
			{ member: 0, ref: maker.ref, callsign: maker.guest.callsign },
			{ member: 1, ref: second.ref, callsign: second.guest.callsign },
			{ member: 2, ref: third.ref, callsign: third.guest.callsign }
		];
		for (const one of [maker, second, third]) {
			expect(one.client.state(made.room.id)?.members).toEqual(members);
		}
		// Nobody's guest id reaches anyone.
		for (const one of [maker, second, third]) {
			const heard = JSON.stringify(one.client.received);
			for (const other of [maker, second, third]) expect(heard).not.toContain(other.guest.guestId);
		}

		await second.client.leave(made.room.id);
		expect(second.client.last).toEqual({ type: 'left', room: made.room.id, reason: 'left' });
		expect(maker.client.state(made.room.id)?.members).toEqual([members[0], members[2]]);
		// A number is not given again while the room runs.
		await second.client.join({ room: made.room.id });
		expect(maker.client.state(made.room.id)?.members.map((one) => one.member)).toEqual([0, 2, 3]);
	});

	it('answers a wrong, malformed or unknown way in the same as a room that is gone', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		const stranger = await person(s);
		const notFound = { type: 'error', code: 'not_found', message: NOT_FOUND_MESSAGE };
		// By id, without having been let in.
		await stranger.client.join({ room: made.room.id });
		expect(stranger.client.last).toEqual(notFound);
		for (const invite of ['AAAAAAAAAAAAAAAA', 'short', made.invite.code.toLowerCase() + 'x']) {
			await stranger.client.join({ invite });
			expect(stranger.client.last).toEqual(notFound);
		}
		await stranger.client.join({ room: 'r_AAAAAAAAAAAAAAAA' });
		expect(stranger.client.last).toEqual(notFound);
		expect(s.rooms.room(made.room.id)?.members.size).toBe(0);
	});

	it('refuses a join naming both or neither, and a message it does not know', async () => {
		const s = setup();
		const one = await person(s);
		await one.client.say({ type: 'join', room: null, invite: null });
		expect(one.client.last).toMatchObject({ type: 'error', code: 'bad_request' });
		await one.client.say({ type: 'join', room: 'r_AAAAAAAAAAAAAAAA', invite: 'AAAAAAAAAAAAAAAA' });
		expect(one.client.last).toMatchObject({ type: 'error', code: 'bad_request' });
		await one.client.say({ type: 'dance' });
		expect(one.client.last).toEqual({
			type: 'error',
			code: 'bad_request',
			message: 'Invalid message: type: is not a known type'
		});
		await one.client.say({ type: 'leave', room: 'r_AAAAAAAAAAAAAAAA', extra: 1 });
		expect(one.client.last).toMatchObject({ type: 'error', code: 'bad_request' });
		await one.client.leave('r_AAAAAAAAAAAAAAAA');
		expect(one.client.last).toMatchObject({ type: 'error', code: 'not_found' });
		// Refusals leave the socket open.
		expect(one.client.closedWith).toBeNull();
	});

	it('holds fifty people, and no more', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie, { mode: 'call', persistent: false });
		await maker.client.join({ room: made.room.id });
		for (let n = 1; n < ROOM_CAPACITY; n += 1) {
			await (await person(s)).client.join({ invite: made.invite.code });
		}
		expect(s.rooms.room(made.room.id)?.members.size).toBe(ROOM_CAPACITY);
		const late = await person(s);
		await late.client.join({ invite: made.invite.code });
		expect(late.client.last).toEqual({
			type: 'error',
			code: 'room_full',
			message: 'This room is full.'
		});
	});

	it('keeps one guest in at most four rooms at once', async () => {
		const s = setup();
		const one = await person(s);
		const ids: string[] = [];
		for (let n = 0; n < 5; n += 1) ids.push((await makeRoom(s.api, one.cookie)).room.id);
		for (const id of ids.slice(0, 4)) await one.client.join({ room: id });
		await one.client.join({ room: ids[4] });
		expect(one.client.last).toEqual({
			type: 'error',
			code: 'rate_limited',
			message: TOO_MANY_ROOMS_MESSAGE
		});
		// Joining one they are in again is no new room.
		await one.client.join({ room: ids[0] });
		expect(one.client.last).toMatchObject({ type: 'room' });
	});

	it('counts a guest with two sockets once, until their last socket goes', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		await maker.client.join({ room: made.room.id });
		const tab = await new Client(s.sockets, maker.cookie).open();
		await tab.join({ invite: made.invite.code });
		// The second tab hears the room; nobody else is told of a change.
		expect(tab.state(made.room.id)?.members).toHaveLength(1);
		const before = maker.client.received.length;
		await tab.drop();
		expect(maker.client.received).toHaveLength(before);
		expect(s.rooms.room(made.room.id)?.members.size).toBe(1);
	});

	it('shows a new callsign in every room the guest is in', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		await maker.client.join({ room: made.room.id });
		const other = await person(s);
		await other.client.join({ invite: made.invite.code });
		const renamed = await send(s.api, 'PATCH', '/api/guest', other.cookie, {
			callsign: 'Night Owl'
		});
		expect(renamed.status).toBe(200);
		expect(maker.client.state(made.room.id)?.members[1]).toEqual({
			member: 1,
			ref: other.ref,
			callsign: 'Night Owl'
		});
		// A new socket joins under the callsign they have now.
		await other.client.leave(made.room.id);
		const fresh = await new Client(s.sockets, other.cookie).open();
		await fresh.join({ room: made.room.id });
		expect(maker.client.state(made.room.id)?.members[1].callsign).toBe('Night Owl');
	});
});

describe('burn on empty (D-6)', () => {
	it('closes an ephemeral room the moment its last member leaves, and its invite with it', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		await maker.client.join({ room: made.room.id });
		await maker.client.leave(made.room.id);
		expect(s.rooms.size).toBe(0);
		const late = await person(s);
		await late.client.join({ invite: made.invite.code });
		expect(late.client.last).toMatchObject({ type: 'error', code: 'not_found' });
		await maker.client.join({ room: made.room.id });
		expect(maker.client.last).toMatchObject({ type: 'error', code: 'not_found' });
	});

	it('waits a moment for someone whose socket dropped, then closes the room', async () => {
		const s = setup({ rooms: { emptyGraceMs: 40 } });
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		await maker.client.join({ room: made.room.id });
		await maker.client.drop();
		expect(s.rooms.room(made.room.id)?.members.size).toBe(0);
		// A reload: back in by the room's id.
		const reloaded = await new Client(s.sockets, maker.cookie).open();
		await reloaded.join({ room: made.room.id });
		expect(reloaded.state(made.room.id)?.members).toHaveLength(1);
		await sleep(80);
		expect(s.rooms.size).toBe(1);
		await reloaded.drop();
		await sleep(80);
		expect(s.rooms.size).toBe(0);
	});
});

describe('Drop a Line', () => {
	it('rings until the other person joins through the one-time link, which nobody else can use', async () => {
		const s = setup();
		const caller = await person(s);
		const made = await makeRoom(s.api, caller.cookie, 'quick');
		expect(made.room).toMatchObject({
			mode: 'call',
			persistent: false,
			direct: true,
			status: 'ringing',
			capacity: 2
		});
		expect(made.invite.kind).toBe('one_time');
		await caller.client.join({ room: made.room.id });
		// The caller opening their own link uses nothing up.
		const tab = await new Client(s.sockets, caller.cookie).open();
		await tab.join({ invite: made.invite.code });
		expect(caller.client.state(made.room.id)?.status).toBe('ringing');

		const callee = await person(s);
		await callee.client.join({ invite: made.invite.code });
		expect(caller.client.state(made.room.id)).toMatchObject({ status: 'open' });
		expect(caller.client.state(made.room.id)?.members.map((one) => one.ref)).toEqual([
			caller.ref,
			callee.ref
		]);

		const third = await person(s);
		await third.client.join({ invite: made.invite.code });
		expect(third.client.last).toMatchObject({ type: 'error', code: 'not_found' });
		// The callee may come back by id after a reload; the call stays open.
		await callee.client.drop();
		const back = await new Client(s.sockets, callee.cookie).open();
		await back.join({ room: made.room.id });
		expect(back.state(made.room.id)?.status).toBe('open');
	});
});

describe('burning an identity', () => {
	it('takes the guest out of every room and never lets them back in by id', async () => {
		const s = setup();
		const maker = await person(s);
		const shared = await makeRoom(s.api, maker.cookie);
		await maker.client.join({ room: shared.room.id });
		const burner = await person(s);
		await burner.client.join({ invite: shared.invite.code });
		const alone = await makeRoom(s.api, burner.cookie);
		await burner.client.join({ room: alone.room.id });

		expect((await send(s.api, 'DELETE', '/api/guest', burner.cookie)).status).toBe(204);
		await s.rooms.settled();
		expect(maker.client.state(shared.room.id)?.members.map((one) => one.ref)).toEqual([maker.ref]);
		// The room they were alone in burned with them.
		expect(s.rooms.room(alone.room.id)).toBeNull();
		expect(s.rooms.room(shared.room.id)?.admitted.has(burner.guest.guestId)).toBe(false);
		expect(burner.client.closedWith).toBe(4401);
		// The voice service heard them go.
		const last = s.lists.filter((list) => list.room === shared.room.id).at(-1);
		expect(last?.members.map((one) => one.publicRef)).toEqual([maker.ref]);
	});
});

describe('voice', () => {
	it('tells the voice service each room’s members as they change, by public reference', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		await maker.client.join({ room: made.room.id });
		const other = await person(s);
		await other.client.join({ invite: made.invite.code });
		await other.client.leave(made.room.id);
		await maker.client.leave(made.room.id);
		await s.rooms.settled();
		expect(
			s.lists.map((list) => ({ room: list.room, members: list.members.map((one) => one.member) }))
		).toEqual([
			{ room: made.room.id, members: [0] },
			{ room: made.room.id, members: [0, 1] },
			{ room: made.room.id, members: [0] },
			{ room: made.room.id, members: [] }
		]);
		expect(s.lists[1].members).toEqual([
			{ member: 0, publicRef: maker.ref },
			{ member: 1, publicRef: other.ref }
		]);
		expect(JSON.stringify(s.lists)).not.toContain(maker.guest.guestId);
	});

	it('sends a list that did not arrive again until it does', async () => {
		const s = setup();
		s.link.up = false;
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		await maker.client.join({ room: made.room.id });
		expect(s.lists).toEqual([]);
		s.link.up = true;
		await s.rooms.settled();
		expect(s.lists.map((list) => list.members.length)).toEqual([1]);
	});

	it('gives a member a token for the room’s voice, and nobody else', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		const early = await send(s.api, 'POST', `/api/rooms/${made.room.id}/voice`, maker.cookie);
		expect(early.status).toBe(403);
		await maker.client.join({ room: made.room.id });
		const granted = await send(s.api, 'POST', `/api/rooms/${made.room.id}/voice`, maker.cookie);
		expect(granted.status).toBe(200);
		const grant = (await granted.json()) as p.VoiceGrantResponse;
		expect(grant).toMatchObject({ room: made.room.id, member: 0, url: '/voice' });
		expect(readToken(voiceKey(secret), grant.token, made.room.id, s.time.now)).toMatchObject({
			room: made.room.id,
			member: 0,
			publicRef: maker.ref
		});
		const stranger = await guestOf(s.site);
		expect(
			(await send(s.api, 'POST', `/api/rooms/${made.room.id}/voice`, stranger.cookie)).status
		).toBe(403);
		expect((await send(s.api, 'POST', `/api/rooms/${made.room.id}/voice`, null)).status).toBe(401);
	});

	it('answers 503 for voice on a server without a voice service', async () => {
		const s = setup({ voice: false });
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie);
		await maker.client.join({ room: made.room.id });
		const answer = await send(s.api, 'POST', `/api/rooms/${made.room.id}/voice`, maker.cookie);
		expect(answer.status).toBe(503);
	});
});

describe('persistent channels', () => {
	it('outlive a restart of the room server, and each join keeps them 30 more days', async () => {
		const store = new MemoryRoomStore();
		const first = setup({ store });
		const maker = await person(first);
		const made = await makeRoom(first.api, maker.cookie, {
			mode: 'walkie_talkie',
			persistent: true
		});
		expect(made.room).toMatchObject({
			persistent: true,
			expires_at: first.time.now + CHANNEL_SECONDS
		});
		await maker.client.join({ room: made.room.id });
		await maker.client.leave(made.room.id);
		// Empty, it leaves memory and stays stored.
		expect(first.rooms.size).toBe(0);
		expect(store.size).toBe(1);

		// Another process on the same store, a day later.
		const second = setup({ store, site: first.site });
		second.time.now = first.time.now + 24 * 3600;
		const back = await new Client(second.sockets, maker.cookie).open();
		await back.join({ invite: made.invite.code });
		expect(back.state(made.room.id)).toMatchObject({
			id: made.room.id,
			name: made.room.name,
			mode: 'walkie_talkie',
			persistent: true,
			expires_at: second.time.now + CHANNEL_SECONDS
		});
	});

	it('are removed 30 days after their last join, invites and all', async () => {
		const store = new MemoryRoomStore();
		const s = setup({ store });
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie, { mode: 'call', persistent: true });
		s.time.now += CHANNEL_SECONDS - 1;
		expect(await s.rooms.tidy()).toBe(0);
		s.time.now += 2;
		await maker.client.join({ invite: made.invite.code });
		expect(maker.client.last).toMatchObject({ type: 'error', code: 'not_found' });
		expect(await s.rooms.tidy()).toBe(1);
		expect(store.size).toBe(0);
	});
});
