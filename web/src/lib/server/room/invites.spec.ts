// Invites in the room server (P2.2): link policies, spoken codes, rotation,
// revocation and their limits, for ephemeral rooms and Persistent Channels.
import { describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { publicRef } from '../api/auth.ts';
import { DEFAULT_LIMITS } from '../api/limits.ts';
import { INVITES_PER_ROOM } from '../api/invites.ts';
import {
	DIRECT_INVITE_MESSAGE,
	NOT_FOUND_MESSAGE,
	ONLY_HOST_MESSAGE,
	TOO_MANY_SPOKEN_MESSAGE
} from './rooms.ts';
import { Client, guestOf, makeRoom, send, setup } from './rooms.testing.ts';
import { MemoryRoomStore } from './store.ts';

type Setup = ReturnType<typeof setup>;

async function person(s: Setup) {
	const { guest, cookie } = await guestOf(s.site);
	const client = await new Client(s.sockets, cookie).open();
	return { guest, cookie, client, ref: publicRef(guest.guestId) };
}

async function invite(
	s: Setup,
	cookie: string,
	room: string,
	body: Partial<p.CreateInviteRequest> = {}
): Promise<p.InviteLink> {
	const response = await send(s.api, 'POST', `/api/rooms/${room}/invites`, cookie, body);
	if (response.status !== 201) {
		throw new Error(`making an invite answered ${response.status}: ${await response.text()}`);
	}
	return (await response.json()) as p.InviteLink;
}

/** A room its maker is in, either kind. */
async function opened(s: Setup, persistent: boolean) {
	const host = await person(s);
	const made = await makeRoom(s.api, host.cookie, { mode: 'walkie_talkie', persistent });
	await host.client.join({ room: made.room.id });
	return { host, made, room: made.room.id };
}

/** Whether a new guest gets in with this code. */
async function admits(s: Setup, code: string, room: string): Promise<boolean> {
	const someone = await person(s);
	await someone.client.join({ invite: code });
	return someone.client.state(room) !== null;
}

describe.each([false, true])('invites of a room (persistent: %s)', (persistent) => {
	it('lets a member make a counted link, which lets in so many people and then nobody', async () => {
		const s = setup();
		const { host, room } = await opened(s, persistent);
		const link = await invite(s, host.cookie, room, { max_uses: 2 });
		expect(link).toMatchObject({ kind: 'max_uses', max_uses: 2, expires_at: null, spoken: null });
		expect(link.path).toBe(`/r/${link.code}`);
		expect(await admits(s, link.code, room)).toBe(true);
		expect(await admits(s, link.code, room)).toBe(true);
		expect(await admits(s, link.code, room)).toBe(false);
		// The room's first link still works.
		expect(s.rooms.room(room)?.members.size).toBe(3);
	});

	it('lets a one-time link in once', async () => {
		const s = setup();
		const { host, room } = await opened(s, persistent);
		const link = await invite(s, host.cookie, room, { max_uses: 1 });
		expect(link).toMatchObject({ kind: 'one_time', max_uses: 1 });
		expect(await admits(s, link.code, room)).toBe(true);
		const late = await person(s);
		await late.client.join({ invite: link.code });
		expect(late.client.errors()).toEqual([
			{ type: 'error', code: 'not_found', message: NOT_FOUND_MESSAGE }
		]);
	});

	it.each([900, 3600, 86_400])(
		'lets an expiring link in for its %i seconds and not after',
		async (seconds) => {
			const s = setup();
			const { host, room } = await opened(s, persistent);
			const link = await invite(s, host.cookie, room, { expires_in: seconds });
			expect(link).toMatchObject({ kind: 'expiring', expires_at: s.time.now + seconds });
			s.time.now += seconds - 1;
			expect(await admits(s, link.code, room)).toBe(true);
			s.time.now += 1;
			expect(await admits(s, link.code, room)).toBe(false);
		}
	);

	it('opens the same invite by its spoken code, as typed, and counts it once', async () => {
		const s = setup();
		const { host, room } = await opened(s, persistent);
		const link = await invite(s, host.cookie, room, { spoken: true, max_uses: 1 });
		expect(link.spoken).toMatch(/^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);
		const typed = (link.spoken as string).toLowerCase().replace('-', ' ');
		expect(await admits(s, typed, room)).toBe(true);
		// Used up through its spoken code, the link is used up too.
		expect(await admits(s, link.code, room)).toBe(false);
	});

	it('lets the host revoke one link, which stops at once while everyone stays', async () => {
		const s = setup();
		const { host, made, room } = await opened(s, persistent);
		const link = await invite(s, host.cookie, room, { spoken: true });
		expect(await admits(s, link.code, room)).toBe(true);
		const other = await person(s);
		await other.client.join({ invite: made.invite.code });
		const notHost = await send(
			s.api,
			'DELETE',
			`/api/rooms/${room}/invites/${link.id}`,
			other.cookie
		);
		expect(notHost.status).toBe(403);
		expect(await notHost.json()).toEqual({ detail: ONLY_HOST_MESSAGE });
		const revoked = await send(
			s.api,
			'DELETE',
			`/api/rooms/${room}/invites/${link.id}`,
			host.cookie
		);
		expect(revoked.status).toBe(204);
		expect(await admits(s, link.code, room)).toBe(false);
		expect(await admits(s, link.spoken as string, room)).toBe(false);
		// Revoked once: not found again. The room's other link still works.
		const again = await send(s.api, 'DELETE', `/api/rooms/${room}/invites/${link.id}`, host.cookie);
		expect(again.status).toBe(404);
		expect(await admits(s, made.invite.code, room)).toBe(true);
		expect(s.rooms.room(room)?.members.size).toBe(4);
	});

	it('lets the host rotate the links: every old one stops, the new one works, nobody leaves', async () => {
		const s = setup();
		const { host, made, room } = await opened(s, persistent);
		const counted = await invite(s, host.cookie, room, { max_uses: 5, spoken: true });
		const guest = await person(s);
		await guest.client.join({ invite: made.invite.code });
		const notHost = await send(s.api, 'POST', `/api/rooms/${room}/invites/rotate`, guest.cookie);
		expect(notHost.status).toBe(403);
		const rotated = await send(s.api, 'POST', `/api/rooms/${room}/invites/rotate`, host.cookie, {
			spoken: true
		});
		expect(rotated.status).toBe(200);
		const link = (await rotated.json()) as p.InviteLink;
		expect(link).toMatchObject({ kind: 'permanent', expires_at: null, max_uses: null });
		expect(link.spoken).not.toBeNull();
		expect(link.code).not.toBe(made.invite.code);
		for (const old of [made.invite.code, counted.code, counted.spoken as string]) {
			expect(await admits(s, old, room)).toBe(false);
		}
		expect(await admits(s, link.code, room)).toBe(true);
		expect(await admits(s, link.spoken as string, room)).toBe(true);
		// The guest who came in through the old link is still here, and may come back by id.
		expect(guest.client.state(room)?.members.map((m) => m.ref)).toContain(guest.ref);
		await guest.client.leave(room);
		await guest.client.join({ room });
		expect(guest.client.state(room)).not.toBeNull();
		// A rotation without a body gives no spoken code.
		const bare = await send(s.api, 'POST', `/api/rooms/${room}/invites/rotate`, host.cookie);
		expect(((await bare.json()) as p.InviteLink).spoken).toBeNull();
	});

	it('lets only members make links, and holds so many that work', async () => {
		const s = setup();
		const { host, room } = await opened(s, persistent);
		const outsider = await person(s);
		const refused = await send(s.api, 'POST', `/api/rooms/${room}/invites`, outsider.cookie, {});
		expect(refused.status).toBe(404);
		// The room's first link counts among them.
		for (let i = 1; i < INVITES_PER_ROOM; i += 1) await invite(s, host.cookie, room);
		const full = await send(s.api, 'POST', `/api/rooms/${room}/invites`, host.cookie, {});
		expect(full.status).toBe(409);
		// Links that no longer work leave room for new ones.
		const rotated = await send(s.api, 'POST', `/api/rooms/${room}/invites/rotate`, host.cookie);
		expect(rotated.status).toBe(200);
		expect((await send(s.api, 'POST', `/api/rooms/${room}/invites`, host.cookie, {})).status).toBe(
			201
		);
	});
});

describe('invites, refused', () => {
	it('refuses a lifetime or a count it does not offer, and a field it does not know', async () => {
		const s = setup();
		const { host, room } = await opened(s, false);
		for (const [body, detail] of [
			[
				{ expires_in: 60 },
				'Invalid request: expires_in: must be one of 900, 3600, 86400 seconds, or null'
			],
			[{ max_uses: 0 }, 'Invalid request: max_uses: must be at least 1'],
			[{ max_uses: 101 }, 'Invalid request: max_uses: must be at most 100']
		] as const) {
			const response = await send(s.api, 'POST', `/api/rooms/${room}/invites`, host.cookie, body);
			expect(response.status).toBe(400);
			expect(((await response.json()) as p.HttpError).detail).toBe(detail);
		}
		const unknown = await send(s.api, 'POST', `/api/rooms/${room}/invites`, host.cookie, {
			forever: true
		});
		expect(unknown.status).toBe(400);
		const anonymous = await send(s.api, 'POST', `/api/rooms/${room}/invites`, null, {});
		expect(anonymous.status).toBe(401);
	});

	it('gives a Drop a Line call no other link', async () => {
		const s = setup();
		const maker = await person(s);
		const made = await makeRoom(s.api, maker.cookie, 'quick');
		await maker.client.join({ room: made.room.id });
		for (const path of ['invites', 'invites/rotate']) {
			const response = await send(
				s.api,
				'POST',
				`/api/rooms/${made.room.id}/${path}`,
				maker.cookie,
				{}
			);
			expect(response.status).toBe(403);
			expect(await response.json()).toEqual({ detail: DIRECT_INVITE_MESSAGE });
		}
	});

	it('forgets an ephemeral room’s links when it burns', async () => {
		const s = setup();
		const { host, room } = await opened(s, false);
		const link = await invite(s, host.cookie, room, { spoken: true });
		await host.client.leave(room);
		await s.rooms.settled();
		expect(s.rooms.room(room)).toBeNull();
		const someone = await person(s);
		await someone.client.join({ invite: link.spoken as string });
		expect(someone.client.errors()[0]?.code).toBe('not_found');
	});

	it('keeps a Persistent Channel’s new links in its store, and none of an ephemeral room’s', async () => {
		const store = new MemoryRoomStore();
		const s = setup({ store });
		const ephemeral = await opened(s, false);
		await invite(s, ephemeral.host.cookie, ephemeral.room, { spoken: true });
		expect(store.invites).toBe(0);
		const channel = await opened(s, true);
		const link = await invite(s, channel.host.cookie, channel.room, { spoken: true });
		expect(store.invites).toBe(2);
		expect(JSON.stringify([...Object.values(store)])).not.toContain(link.code);
	});

	it('limits spoken codes tried, per guest and per network, whether they open anything or not', async () => {
		const s = setup({ limits: { ...DEFAULT_LIMITS } });
		const { host, room } = await opened(s, false);
		const link = await invite(s, host.cookie, room, { spoken: true });
		const guesser = await person(s);
		for (let i = 0; i < DEFAULT_LIMITS.spokenBurst; i += 1) {
			await guesser.client.join({ invite: 'ZZZZ-ZZZZ' });
		}
		await guesser.client.join({ invite: link.spoken as string });
		expect(guesser.client.last).toEqual({
			type: 'error',
			code: 'rate_limited',
			message: TOO_MANY_SPOKEN_MESSAGE
		});
		// A minute later the guest may try one more.
		s.time.now += 60;
		await guesser.client.join({ invite: link.spoken as string });
		expect(guesser.client.state(room)).not.toBeNull();
		// Links are not counted: they are 96 bits.
		const linker = await person(s);
		for (let i = 0; i < 20; i += 1) await linker.client.join({ invite: 'AAAAAAAAAAAAAAAA' });
		expect(linker.client.errors().every((e) => e.code === 'not_found')).toBe(true);
		// Many guests on one network share its limit.
		let limited = false;
		for (let i = 0; i < DEFAULT_LIMITS.spokenNetworkBurst && !limited; i += 1) {
			const next = await person(s);
			for (let j = 0; j < 5; j += 1) await next.client.join({ invite: 'ZZZZ-ZZZZ' });
			limited = next.client.errors().some((e) => e.code === 'rate_limited');
		}
		expect(limited).toBe(true);
	});

	it('limits how many links one guest makes', async () => {
		const s = setup({ limits: { ...DEFAULT_LIMITS } });
		const { host, room } = await opened(s, false);
		for (let i = 0; i < DEFAULT_LIMITS.newInviteBurst; i += 1) await invite(s, host.cookie, room);
		const refused = await send(s.api, 'POST', `/api/rooms/${room}/invites`, host.cookie, {});
		expect(refused.status).toBe(429);
		expect(refused.headers.get('retry-after')).toBe('10');
	});
});
