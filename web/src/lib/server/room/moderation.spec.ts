// Moderation (P2.4): raised hands, the host and its succession (Q-17), the
// lock, the waiting lobby, mute all and an unmute asked, live mode switches,
// and kicks, which take someone out of the room's voice (and so out of its MLS
// group) and keep them out while the room runs.
import { describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { publicRef } from '../api/auth.ts';
import { inviteHash } from '../api/invites.ts';
import {
	BANNED_MESSAGE,
	LOCKED_MESSAGE,
	NOT_WAITING_MESSAGE,
	NOT_YOURSELF_MESSAGE,
	ONLY_HOST_MESSAGE
} from './rooms.ts';
import { hostKey } from './room.ts';
import { Client, guestOf, makeRoom, send, setup } from './rooms.testing.ts';
import { MemoryRoomStore } from './store.ts';

type Setup = ReturnType<typeof setup>;

/** A guest with an open socket. */
async function person(s: Setup) {
	const { guest, cookie } = await guestOf(s.site);
	const client = await new Client(s.sockets, cookie).open();
	return { guest, cookie, client, ref: publicRef(guest.guestId) };
}

/** A meeting its maker is in, and a second member who joined through its invite. */
async function meeting(s: Setup, body: Partial<p.CreateRoomRequest> = {}) {
	const host = await person(s);
	const made = await makeRoom(s.api, host.cookie, { mode: 'meeting', persistent: false, ...body });
	const room = made.room.id;
	await host.client.join({ room });
	const guest = await person(s);
	await guest.client.join({ invite: made.invite.code });
	return { host, guest, made, room };
}

function numberOf(client: Client, room: string, ref: string): number {
	const member = client.state(room)?.members.find((one) => one.ref === ref);
	if (!member) throw new Error(`${ref} is not in ${room}`);
	return member.member;
}

const types = (client: Client) => client.received.map((message) => message.type);

describe('raised hands', () => {
	it('queues hands in the order raised, for everyone to see, and lowers them', async () => {
		const s = setup();
		const { host, guest, made, room } = await meeting(s);
		const third = await person(s);
		await third.client.join({ invite: made.invite.code });
		await third.client.say({ type: 'hand.raise', room });
		await guest.client.say({ type: 'hand.raise', room });
		// A second raise changes nothing.
		await third.client.say({ type: 'hand.raise', room });
		const thirdNumber = numberOf(host.client, room, third.ref);
		const guestNumber = numberOf(host.client, room, guest.ref);
		expect(host.client.state(room)?.hands).toEqual([thirdNumber, guestNumber]);
		expect(guest.client.state(room)?.hands).toEqual([thirdNumber, guestNumber]);

		await third.client.say({ type: 'hand.lower', room });
		expect(host.client.state(room)?.hands).toEqual([guestNumber]);
		// The host dismisses a hand; a member who is not host may not.
		await third.client.say({ type: 'hand.raise', room });
		await guest.client.say({ type: 'hand.dismiss', room, member: thirdNumber });
		expect(guest.client.errors().at(-1)).toMatchObject({
			code: 'not_allowed',
			message: ONLY_HOST_MESSAGE
		});
		await host.client.say({ type: 'hand.dismiss', room, member: guestNumber });
		expect(host.client.state(room)?.hands).toEqual([thirdNumber]);
		// A hand goes down with whoever leaves.
		await third.client.leave(room);
		expect(host.client.state(room)?.hands).toEqual([]);
		expect(host.client.errors()).toEqual([]);
	});
});

describe('the host', () => {
	it('is the maker, who may hand the room on; only the host moderates', async () => {
		const s = setup();
		const { host, guest, room } = await meeting(s);
		const guestNumber = numberOf(host.client, room, guest.ref);
		const hostNumber = numberOf(host.client, room, host.ref);
		expect(host.client.state(room)?.host).toBe(hostNumber);

		for (const message of [
			{ type: 'room.lock', room, locked: true },
			{ type: 'room.lobby', room, lobby: true },
			{ type: 'mute.all', room },
			{ type: 'unmute.ask', room, member: hostNumber },
			{ type: 'room.mode', room, mode: 'call' },
			{ type: 'member.kick', room, member: hostNumber },
			{ type: 'host.transfer', room, member: guestNumber }
		]) {
			await guest.client.say(message);
			expect(guest.client.last, message.type).toMatchObject({
				type: 'error',
				code: 'not_allowed',
				message: ONLY_HOST_MESSAGE
			});
		}
		// The host cannot hand the room to themselves, kick themselves, or ask themselves to unmute.
		for (const message of [
			{ type: 'host.transfer', room, member: hostNumber },
			{ type: 'member.kick', room, member: hostNumber },
			{ type: 'unmute.ask', room, member: hostNumber }
		]) {
			await host.client.say(message);
			expect(host.client.last).toMatchObject({
				code: 'bad_request',
				message: NOT_YOURSELF_MESSAGE
			});
		}
		await host.client.say({ type: 'member.kick', room, member: 999 });
		expect(host.client.last).toMatchObject({ type: 'error', code: 'not_found' });

		await host.client.say({ type: 'host.transfer', room, member: guestNumber });
		expect(guest.client.state(room)?.host).toBe(guestNumber);
		await host.client.say({ type: 'room.lock', room, locked: true });
		expect(host.client.last).toMatchObject({ code: 'not_allowed' });
		await guest.client.say({ type: 'room.lock', room, locked: true });
		expect(host.client.state(room)?.locked).toBe(true);
	});

	it('passes to whoever has been in longest when the host goes, and back to the maker who returns (Q-17)', async () => {
		const s = setup();
		const { host, guest, made, room } = await meeting(s);
		const third = await person(s);
		await third.client.join({ invite: made.invite.code });
		await host.client.drop();
		const guestNumber = numberOf(guest.client, room, guest.ref);
		expect(guest.client.state(room)?.host).toBe(guestNumber);
		// The maker reloads and comes back by the room's id: the host is theirs again.
		const back = await new Client(s.sockets, host.cookie).open();
		await back.join({ room });
		const makerNumber = numberOf(back, room, host.ref);
		expect(guest.client.state(room)?.host).toBe(makerNumber);
		// Once they hand it on, coming back does not take it back.
		await back.say({ type: 'host.transfer', room, member: guestNumber });
		await back.leave(room);
		await back.join({ room });
		expect(back.state(room)?.host).toBe(guestNumber);
		// The host leaving passes it to the longest present: the third, who joined before the maker's return.
		await guest.client.leave(room);
		expect(back.state(room)?.host).toBe(numberOf(back, room, third.ref));
	});

	it('is known after a restart by its key alone: the maker of a Persistent Channel reclaims it', async () => {
		const store = new MemoryRoomStore();
		const first = setup({ store });
		const maker = await person(first);
		const made = await makeRoom(first.api, maker.cookie, { mode: 'meeting', persistent: true });
		const room = made.room.id;
		await maker.client.join({ room });
		await maker.client.leave(room);
		first.rooms.stop();

		// A restart: the same guests and channels, a new room server.
		const next = setup({ store, site: first.site });
		const early = await person(next);
		await early.client.join({ invite: made.invite.code });
		expect(early.client.state(room)?.host).toBe(numberOf(early.client, room, early.ref));
		const returning = await new Client(next.sockets, maker.cookie).open();
		await returning.join({ invite: made.invite.code });
		expect(early.client.state(room)?.host).toBe(numberOf(early.client, room, maker.ref));
		// The key names nobody: it is a hash only the maker's session matches.
		expect(next.rooms.room(room)?.settings.hostKey).toBe(hostKey(room, maker.guest.guestId));
		expect(next.rooms.room(room)?.settings.hostKey).not.toContain(maker.guest.guestId);
		next.rooms.stop();
	});
});

describe('the lock', () => {
	it('keeps out anyone new, lets whoever the room admitted back, and opens again', async () => {
		const s = setup();
		const { host, guest, made, room } = await meeting(s);
		await host.client.say({ type: 'room.lock', room, locked: true });
		expect(guest.client.state(room)?.locked).toBe(true);
		const newcomer = await person(s);
		await newcomer.client.join({ invite: made.invite.code });
		expect(newcomer.client.last).toEqual({
			type: 'error',
			code: 'room_locked',
			message: LOCKED_MESSAGE
		});
		// A member who reloads comes back.
		await guest.client.drop();
		const back = await new Client(s.sockets, guest.cookie).open();
		await back.join({ room });
		expect(back.state(room)?.members).toHaveLength(2);
		await host.client.say({ type: 'room.lock', room, locked: false });
		await newcomer.client.join({ invite: made.invite.code });
		expect(newcomer.client.state(room)?.members).toHaveLength(3);
	});
});

describe('the waiting lobby', () => {
	it('holds a knock outside the room and its voice until the host admits it', async () => {
		const s = setup();
		const { host, guest, made, room } = await meeting(s, { lobby: true });
		// The second person knocked rather than joined.
		expect(guest.client.last).toEqual({
			type: 'waiting',
			room,
			name: made.room.name
		});
		expect(guest.client.state(room)).toBeNull();
		const waiting = host.client.state(room);
		expect(waiting?.lobby).toBe(true);
		expect(waiting?.members.map((one) => one.ref)).toEqual([host.ref]);
		expect(waiting?.waiting).toEqual([{ ref: guest.ref, callsign: guest.guest.callsign }]);
		// No voice for someone waiting: no token, and not in the list the voice service hears.
		expect((await send(s.api, 'POST', `/api/rooms/${room}/voice`, guest.cookie)).status).toBe(403);
		await s.rooms.settled();
		expect(JSON.stringify(s.lists)).not.toContain(guest.ref);

		// A third member sees nobody waiting: the list is the host's.
		await host.client.say({ type: 'lobby.admit', room, ref: guest.ref });
		expect(guest.client.state(room)?.members.map((one) => one.ref)).toEqual([host.ref, guest.ref]);
		expect(guest.client.state(room)?.waiting).toEqual([]);
		expect(host.client.state(room)?.waiting).toEqual([]);
		await s.rooms.settled();
		expect(s.lists.at(-1)?.members.map((one) => one.publicRef)).toEqual([host.ref, guest.ref]);
		expect((await send(s.api, 'POST', `/api/rooms/${room}/voice`, guest.cookie)).status).toBe(200);

		const other = await person(s);
		await other.client.join({ invite: made.invite.code });
		expect(guest.client.state(room)?.waiting).toEqual([]);
		expect(host.client.state(room)?.waiting.map((one) => one.ref)).toEqual([other.ref]);
		// Someone admitted before comes back past the lobby.
		await guest.client.drop();
		const back = await new Client(s.sockets, guest.cookie).open();
		await back.join({ room });
		expect(back.state(room)?.members).toHaveLength(2);
		expect(host.client.errors()).toEqual([]);
	});

	it('turns a knock down: the guest never enters the room or its voice', async () => {
		const s = setup();
		const { host, guest, room } = await meeting(s, { lobby: true });
		await host.client.say({ type: 'lobby.decline', room, ref: guest.ref });
		expect(guest.client.last).toEqual({ type: 'left', room, reason: 'declined' });
		expect(host.client.state(room)?.waiting).toEqual([]);
		await host.client.say({ type: 'lobby.admit', room, ref: guest.ref });
		expect(host.client.last).toMatchObject({ code: 'not_found', message: NOT_WAITING_MESSAGE });
		await s.rooms.settled();
		expect(JSON.stringify(s.lists)).not.toContain(guest.ref);
	});

	it('lets everyone waiting in when it is turned off, and forgets a knock whose socket closed', async () => {
		const s = setup();
		const { host, guest, made, room } = await meeting(s, { lobby: true });
		const gone = await person(s);
		await gone.client.join({ invite: made.invite.code });
		await gone.client.drop();
		expect(host.client.state(room)?.waiting.map((one) => one.ref)).toEqual([guest.ref]);
		const third = await person(s);
		await third.client.join({ invite: made.invite.code });
		// A knock may be withdrawn by leaving.
		await third.client.leave(room);
		expect(third.client.last).toEqual({ type: 'left', room, reason: 'left' });
		await third.client.join({ invite: made.invite.code });
		await host.client.say({ type: 'room.lobby', room, lobby: false });
		expect(host.client.state(room)?.members.map((one) => one.ref)).toEqual([
			host.ref,
			guest.ref,
			third.ref
		]);
		expect(host.client.state(room)?.lobby).toBe(false);
		expect(types(guest.client)).toContain('room');
	});

	it('lets the maker in past it, and someone into a room with nobody to answer', async () => {
		const s = setup();
		const host = await person(s);
		const made = await makeRoom(s.api, host.cookie, {
			mode: 'meeting',
			persistent: false,
			lobby: true
		});
		const room = made.room.id;
		const early = await person(s);
		// Nobody is in the room: no host to knock to.
		await early.client.join({ invite: made.invite.code });
		expect(early.client.state(room)?.members).toHaveLength(1);
		await host.client.join({ room });
		expect(host.client.state(room)?.members).toHaveLength(2);
	});

	it('tells whoever still waits when the room closes', async () => {
		const s = setup();
		const { host, guest, room } = await meeting(s, { lobby: true });
		await host.client.leave(room);
		expect(guest.client.last).toEqual({ type: 'left', room, reason: 'closed' });
		expect(s.rooms.room(room)).toBeNull();
	});
});

describe('mute all and an unmute asked', () => {
	it('asks everyone else to mute, and one person to unmute, changing nothing else', async () => {
		const s = setup();
		const { host, guest, made, room } = await meeting(s);
		const third = await person(s);
		await third.client.join({ invite: made.invite.code });
		const before = host.client.received.length;
		await host.client.say({ type: 'mute.all', room });
		expect(guest.client.last).toEqual({ type: 'muted', room });
		expect(third.client.last).toEqual({ type: 'muted', room });
		// The host hears nothing back, and the room's state did not change.
		expect(host.client.received.length).toBe(before);
		await host.client.say({
			type: 'unmute.ask',
			room,
			member: numberOf(host.client, room, guest.ref)
		});
		expect(guest.client.last).toEqual({ type: 'unmute.asked', room });
		expect(third.client.last).toEqual({ type: 'muted', room });
	});
});

describe('switching the mode', () => {
	it('switches live without dropping anyone from the room or its voice', async () => {
		const s = setup();
		const { host, guest, room } = await meeting(s, {});
		await s.rooms.settled();
		const lists = s.lists.length;
		await host.client.say({ type: 'room.mode', room, mode: 'walkie_talkie' });
		expect(guest.client.state(room)).toMatchObject({
			mode: 'walkie_talkie',
			floor: { control: 'single', holder: null }
		});
		await guest.client.say({ type: 'floor.claim', room });
		expect(types(guest.client)).toContain('floor.granted');
		// Leaving Walkie-Talkie mode frees the floor.
		await host.client.say({ type: 'room.mode', room, mode: 'call' });
		expect(guest.client.state(room)).toMatchObject({ mode: 'call', floor: null });
		await host.client.say({ type: 'room.mode', room, mode: 'walkie_talkie' });
		expect(guest.client.state(room)?.floor?.holder).toBeNull();
		await s.rooms.settled();
		// Nobody joined or left the voice: it heard no new list.
		expect(s.lists.length).toBe(lists);
		expect(guest.client.state(room)?.members).toHaveLength(2);
	});

	it('keeps a channel’s new mode, and leaves a Drop a Line call a call', async () => {
		const store = new MemoryRoomStore();
		const s = setup({ store });
		const { host, room } = await meeting(s, { persistent: true });
		await host.client.say({ type: 'room.mode', room, mode: 'walkie_talkie' });
		await host.client.say({ type: 'room.lobby', room, lobby: true });
		const code = await makeInviteCode(s, host.cookie, room);
		const kept = await store.findByInvite(inviteHash(code), false, s.time.now);
		expect(kept?.room).toMatchObject({ mode: 'walkie_talkie', lobby: true });

		const caller = await person(s);
		const line = await makeRoom(s.api, caller.cookie, 'quick');
		await caller.client.join({ room: line.room.id });
		await caller.client.say({ type: 'room.mode', room: line.room.id, mode: 'meeting' });
		expect(caller.client.last).toMatchObject({ type: 'error', code: 'not_allowed' });
	});
});

/** Another link to a room, made by one of its members. */
async function makeInviteCode(s: Setup, cookie: string, room: string): Promise<string> {
	const response = await send(s.api, 'POST', `/api/rooms/${room}/invites`, cookie, {
		expires_in: null,
		max_uses: null,
		spoken: false
	});
	return ((await response.json()) as p.InviteLink).code;
}

describe('a kick', () => {
	it('takes someone out of the room and its voice at once, and keeps them out while it runs', async () => {
		const s = setup();
		const { host, guest, made, room } = await meeting(s);
		await guest.client.say({ type: 'hand.raise', room });
		const second = await new Client(s.sockets, guest.cookie).open();
		await second.join({ room });
		await host.client.say({
			type: 'member.kick',
			room,
			member: numberOf(host.client, room, guest.ref)
		});
		// Every socket of theirs hears it.
		expect(guest.client.last).toEqual({ type: 'left', room, reason: 'kicked' });
		expect(second.last).toEqual({ type: 'left', room, reason: 'kicked' });
		expect(host.client.state(room)).toMatchObject({ members: [{ ref: host.ref }], hands: [] });
		// The voice service hears a list without them: it removes their leaf, and the epoch moves on.
		await s.rooms.settled();
		expect(s.lists.at(-1)?.members.map((one) => one.publicRef)).toEqual([host.ref]);
		expect((await send(s.api, 'POST', `/api/rooms/${room}/voice`, guest.cookie)).status).toBe(403);
		// Not through the invite, a new one, or by the room's id.
		await guest.client.join({ invite: made.invite.code });
		expect(guest.client.last).toEqual({
			type: 'error',
			code: 'not_allowed',
			message: BANNED_MESSAGE
		});
		await guest.client.join({ invite: await makeInviteCode(s, host.cookie, room) });
		expect(guest.client.last).toMatchObject({ code: 'not_allowed' });
		await guest.client.join({ room });
		expect(guest.client.last).toMatchObject({ type: 'error', code: 'not_found' });
		// Their messages to the room are refused.
		await guest.client.say({ type: 'hand.raise', room });
		expect(guest.client.last).toMatchObject({ type: 'error', code: 'not_found' });
	});
});
