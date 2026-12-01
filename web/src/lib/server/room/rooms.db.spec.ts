// The room server on PostgreSQL (P2.1): an ephemeral room writes no row (D-6),
// a Persistent Channel is one row and its invite's hash, survives a restart,
// and is removed 30 days after its last join (Q-9). Its other invites (P2.2)
// keep only their hashes and limits, survive a restart, and leave no row once
// revoked, rotated away or past use.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { issueSession, publicRef } from '../api/auth.ts';
import { inviteHash, spokenHash } from '../api/invites.ts';
import { createRuntime, type Runtime } from '../api/runtime.ts';
import { migrate } from '../db/migrate.ts';
import { execute, resetDatabase, testDatabaseUrl } from '../db/testing.ts';
import { Client } from './rooms.testing.ts';
import { hostKey } from './room.ts';
import { CHANNEL_SECONDS } from './store.ts';

const url = testDatabaseUrl();
const SECRET = 'a secret for the room database tests';
const HOST = 'hollerkey.test';

describe.skipIf(!url)('rooms on PostgreSQL', () => {
	const database = url as string;
	const running: Runtime[] = [];

	function runtime(): Runtime {
		const made = createRuntime({ HOLLERKEY_SECRET: SECRET, DATABASE_URL: database });
		running.push(made);
		return made;
	}

	async function send(
		api: Runtime['api'],
		method: string,
		path: string,
		cookie?: string,
		body?: unknown
	) {
		const headers = new Headers({ host: HOST, origin: `https://${HOST}` });
		if (cookie) headers.set('cookie', `hk_session=${cookie}`);
		return api(
			new Request(`https://${HOST}${path}`, {
				method,
				headers,
				body: body === undefined ? null : JSON.stringify(body)
			}),
			{ peer: '203.0.113.7' }
		);
	}

	async function rows(sql: string, values: unknown[] = []) {
		return (await execute(database, sql, values)).rows as Record<string, unknown>[];
	}

	/** A guest of the runtime, with an open socket. */
	async function person(made: Runtime) {
		const guest = await made.site.guests.create();
		const cookie = issueSession(Buffer.from(SECRET), guest.guestId, Date.now() / 1000);
		return { guest, cookie, client: await new Client(made.sockets, cookie).open() };
	}

	async function make(
		made: Runtime,
		cookie: string,
		body: (Omit<p.CreateRoomRequest, 'floor'> & Partial<p.CreateRoomRequest>) | 'quick'
	) {
		const response =
			body === 'quick'
				? await send(made.api, 'POST', '/api/rooms/quick', cookie)
				: await send(made.api, 'POST', '/api/rooms', cookie, body);
		expect(response.status).toBe(201);
		return (await response.json()) as p.CreateRoomResponse;
	}

	beforeAll(async () => {
		await resetDatabase(database);
		await migrate(database);
	});
	beforeEach(async () => {
		await execute(database, 'TRUNCATE guests, rooms CASCADE');
	});
	afterEach(async () => {
		while (running.length) await running.pop()!.close();
	});

	it('writes no row for an ephemeral room or a Drop a Line call, from first join to burn', async () => {
		const live = runtime();
		await live.start();
		const maker = await person(live);
		const other = await person(live);
		for (const body of [
			{ mode: 'walkie_talkie', persistent: false },
			{ mode: 'call', persistent: false },
			{ mode: 'meeting', persistent: false },
			'quick'
		] as const) {
			const made = await make(live, maker.cookie, body);
			await maker.client.join({ room: made.room.id });
			await other.client.join({ invite: made.invite.code });
			expect(await rows('SELECT * FROM rooms')).toEqual([]);
			expect(await rows('SELECT * FROM room_invites')).toEqual([]);
			await other.client.leave(made.room.id);
			await maker.client.leave(made.room.id);
		}
		expect(live.rooms.size).toBe(0);
		expect(await rows('SELECT count(*)::int AS n FROM rooms')).toEqual([{ n: 0 }]);
		expect(await rows('SELECT count(*)::int AS n FROM room_invites')).toEqual([{ n: 0 }]);
	});

	it('keeps a Persistent Channel as one row and its invite’s hash, and restores it after a restart', async () => {
		const first = runtime();
		await first.start();
		const maker = await person(first);
		const made = await make(first, maker.cookie, { mode: 'meeting', persistent: true });
		expect(await rows('SELECT id, name, mode, options, status FROM rooms')).toEqual([
			{
				id: made.room.id,
				name: made.room.name,
				mode: 'meeting',
				options: { floor: { control: 'single', seconds: 60 }, lobby: false },
				status: 'open'
			}
		]);
		const invites = await rows('SELECT room_id, code_hash, kind, uses FROM room_invites');
		expect(invites).toEqual([
			{ room_id: made.room.id, code_hash: inviteHash(made.invite.code), kind: 'permanent', uses: 0 }
		]);
		// The code itself is nowhere in the database.
		expect(JSON.stringify(await rows('SELECT * FROM rooms, room_invites'))).not.toContain(
			made.invite.code
		);
		await maker.client.join({ room: made.room.id });
		const other = await person(first);
		await other.client.join({ invite: made.invite.code });
		expect(await rows('SELECT uses FROM room_invites')).toEqual([{ uses: 1 }]);

		// The server stops with people in the room, and another starts on the same database.
		await first.close();
		const second = runtime();
		await second.start();
		const back = await new Client(second.sockets, maker.cookie).open();
		await back.join({ invite: made.invite.code });
		const state = back.state(made.room.id);
		expect(state).toMatchObject({
			id: made.room.id,
			name: made.room.name,
			mode: 'meeting',
			persistent: true,
			members: [{ member: 0, callsign: maker.guest.callsign }]
		});
		const [{ expires }] = await rows(
			'SELECT extract(epoch FROM expires_at)::float8 AS expires FROM rooms'
		);
		expect(state?.expires_at).toBe(expires);
		expect(Math.abs((expires as number) - (Date.now() / 1000 + CHANNEL_SECONDS))).toBeLessThan(60);
	});

	it('keeps a channel’s other invites as hashes and limits, through a restart, and drops dead ones', async () => {
		const first = runtime();
		await first.start();
		const maker = await person(first);
		const made = await make(first, maker.cookie, { mode: 'walkie_talkie', persistent: true });
		await maker.client.join({ room: made.room.id });
		const ask = async (body: Partial<p.CreateInviteRequest>) => {
			const response = await send(
				first.api,
				'POST',
				`/api/rooms/${made.room.id}/invites`,
				maker.cookie,
				body
			);
			expect(response.status).toBe(201);
			return (await response.json()) as p.InviteLink;
		};
		const counted = await ask({ max_uses: 3, expires_in: 3600, spoken: true });
		const once = await ask({ max_uses: 1 });
		const expiring = await ask({ expires_in: 900 });
		const table = await rows(
			`SELECT code_hash, spoken_code_hash, kind, max_uses, uses,
				extract(epoch FROM expires_at)::float8 AS expires
			 FROM room_invites ORDER BY id`
		);
		expect(table).toEqual([
			{
				code_hash: inviteHash(made.invite.code),
				spoken_code_hash: null,
				kind: 'permanent',
				max_uses: null,
				uses: 0,
				expires: null
			},
			{
				code_hash: inviteHash(counted.code),
				spoken_code_hash: spokenHash(counted.spoken as string),
				kind: 'max_uses',
				max_uses: 3,
				uses: 0,
				expires: counted.expires_at
			},
			// A one-time invite keeps no count: its kind says it.
			{
				code_hash: inviteHash(once.code),
				spoken_code_hash: null,
				kind: 'one_time',
				max_uses: null,
				uses: 0,
				expires: null
			},
			{
				code_hash: inviteHash(expiring.code),
				spoken_code_hash: null,
				kind: 'expiring',
				max_uses: null,
				uses: 0,
				expires: expiring.expires_at
			}
		]);
		const everything = JSON.stringify(await rows('SELECT * FROM rooms, room_invites'));
		for (const code of [counted.code, counted.spoken as string, once.code, expiring.code]) {
			expect(everything).not.toContain(code);
		}

		// After a restart, the spoken code opens the channel and counts against its link.
		await first.close();
		const second = runtime();
		await second.start();
		const caller = await person(second);
		await caller.client.join({ invite: counted.spoken!.toLowerCase() });
		expect(caller.client.state(made.room.id)).not.toBeNull();
		const onceIn = await person(second);
		await onceIn.client.join({ invite: once.code });
		expect(onceIn.client.state(made.room.id)).not.toBeNull();
		const onceLate = await person(second);
		await onceLate.client.join({ invite: once.code });
		expect(onceLate.client.last).toMatchObject({ type: 'error', code: 'not_found' });
		expect(
			await rows(
				`SELECT kind, uses FROM room_invites WHERE kind IN ('max_uses', 'one_time') ORDER BY id`
			)
		).toEqual([
			{ kind: 'max_uses', uses: 1 },
			{ kind: 'one_time', uses: 1 }
		]);

		// Past its time an expiring invite opens nothing.
		await execute(
			database,
			`UPDATE room_invites SET expires_at = now() - interval '1 second' WHERE code_hash = $1`,
			[inviteHash(expiring.code)]
		);
		const lateExpiring = await person(second);
		await lateExpiring.client.join({ invite: expiring.code });
		expect(lateExpiring.client.last).toMatchObject({ type: 'error', code: 'not_found' });

		// The host revokes the counted link: its row goes. After a restart the
		// channel's maker takes the host back on returning (Q-17, P2.4); the
		// caller, host until then, may revoke no more.
		const back = await new Client(second.sockets, maker.cookie).open();
		await back.join({ invite: made.invite.code });
		const path = `/api/rooms/${made.room.id}/invites/${counted.id}`;
		expect((await send(second.api, 'DELETE', path, caller.cookie)).status).toBe(403);
		const revoked = await send(second.api, 'DELETE', path, maker.cookie);
		expect(revoked.status).toBe(204);
		expect(
			await rows('SELECT 1 FROM room_invites WHERE code_hash = $1', [inviteHash(counted.code)])
		).toEqual([]);

		// A tidy drops what works no more: the used-up one-time link, the expired one.
		await second.rooms.tidy();
		expect(await rows('SELECT kind FROM room_invites ORDER BY id')).toEqual([
			{ kind: 'permanent' }
		]);

		// A rotation leaves one row: the new link, which works; the old one does not.
		const rotated = await send(
			second.api,
			'POST',
			`/api/rooms/${made.room.id}/invites/rotate`,
			maker.cookie,
			{ spoken: true }
		);
		expect(rotated.status).toBe(200);
		const fresh = (await rotated.json()) as p.InviteLink;
		expect(await rows('SELECT code_hash, spoken_code_hash, kind FROM room_invites')).toEqual([
			{
				code_hash: inviteHash(fresh.code),
				spoken_code_hash: spokenHash(fresh.spoken as string),
				kind: 'permanent'
			}
		]);
		const oldLink = await person(second);
		await oldLink.client.join({ invite: made.invite.code });
		expect(oldLink.client.last).toMatchObject({ type: 'error', code: 'not_found' });
		const newLink = await person(second);
		await newLink.client.join({ invite: fresh.code });
		expect(newLink.client.state(made.room.id)).not.toBeNull();
		// Nobody left on the way: the caller, the one-time guest, the maker and the newcomer.
		expect(second.rooms.room(made.room.id)?.members.size).toBe(4);
	});

	it('removes a channel unused for 30 days at start-up, invites and all', async () => {
		const live = runtime();
		const maker = await person(live);
		const kept = await make(live, maker.cookie, { mode: 'call', persistent: true });
		const gone = await make(live, maker.cookie, { mode: 'call', persistent: true });
		await execute(
			database,
			`UPDATE rooms SET expires_at = now() - interval '1 second' WHERE id = $1`,
			[gone.room.id]
		);
		// Past its time, its invite opens nothing even before the tidy.
		await maker.client.join({ invite: gone.invite.code });
		expect(maker.client.last).toMatchObject({ type: 'error', code: 'not_found' });

		const next = runtime();
		await next.start();
		expect(await rows('SELECT id FROM rooms')).toEqual([{ id: kept.room.id }]);
		expect(await rows('SELECT room_id FROM room_invites')).toEqual([{ room_id: kept.room.id }]);
	});

	it('keeps a channel’s floor across a restart, and reads a row from before P2.3 as the default', async () => {
		const first = runtime();
		await first.start();
		const maker = await person(first);
		const made = await make(first, maker.cookie, {
			mode: 'walkie_talkie',
			persistent: true,
			floor: { control: 'single', seconds: 30 }
		});
		await maker.client.join({ room: made.room.id });
		await maker.client.say({
			type: 'floor.policy',
			room: made.room.id,
			control: 'open',
			seconds: 120
		});
		expect(maker.client.last).toMatchObject({
			type: 'floor.state',
			floor: { control: 'open', seconds: 120, holder: null }
		});
		expect(await rows('SELECT options FROM rooms')).toEqual([
			{ options: { floor: { control: 'open', seconds: 120 }, lobby: false } }
		]);
		await first.close();

		const next = runtime();
		await next.start();
		const back = await person(next);
		await back.client.join({ invite: made.invite.code });
		expect(back.client.state(made.room.id)?.floor).toEqual({
			control: 'open',
			seconds: 120,
			holder: null,
			left_ms: null
		});
		await back.client.leave(made.room.id);
		// A channel stored before floors were kept has none in its options.
		await execute(database, `UPDATE rooms SET options = '{}'::jsonb`);
		await back.client.join({ invite: made.invite.code });
		expect(back.client.state(made.room.id)?.floor).toMatchObject({
			control: 'single',
			seconds: 60
		});
	});

	it('keeps a channel’s lobby, mode and maker’s key through a restart, and writes no row for a moderated ephemeral room (P2.4)', async () => {
		const first = runtime();
		await first.start();
		const maker = await person(first);
		const made = await make(first, maker.cookie, {
			mode: 'meeting',
			persistent: true,
			lobby: true
		});
		const room = made.room.id;
		await maker.client.join({ room });
		await maker.client.say({ type: 'room.mode', room, mode: 'call' });
		const [row] = await rows('SELECT mode, options, host_token_hash FROM rooms');
		expect(row).toEqual({
			mode: 'call',
			options: { floor: { control: 'single', seconds: 60 }, lobby: true },
			host_token_hash: hostKey(room, maker.guest.guestId)
		});
		// The row names nobody: no guest id or reference is in it.
		const text = JSON.stringify(await rows('SELECT * FROM rooms'));
		expect(text).not.toContain(maker.guest.guestId);
		expect(text).not.toContain(publicRef(maker.guest.guestId));
		await first.close();

		// After a restart: someone else gets in first (nobody to knock to) and is host,
		// until the maker comes back through the link and takes it.
		const next = runtime();
		await next.start();
		const early = await person(next);
		await early.client.join({ invite: made.invite.code });
		expect(early.client.state(room)).toMatchObject({ mode: 'call', lobby: true, host: 0 });
		const late = await person(next);
		await late.client.join({ invite: made.invite.code });
		expect(late.client.last).toMatchObject({ type: 'waiting', room });
		const back = await new Client(next.sockets, maker.cookie).open();
		await back.join({ invite: made.invite.code });
		const state = back.state(room);
		expect(state?.host).toBe(
			state?.members.find((one) => one.callsign === maker.guest.callsign)?.member
		);
		expect(state?.waiting.map((one) => one.callsign)).toEqual([late.guest.callsign]);
		await back.say({ type: 'room.lobby', room, lobby: false });
		expect((await rows('SELECT options FROM rooms'))[0].options).toMatchObject({ lobby: false });
		expect(back.state(room)?.members).toHaveLength(3);

		// An ephemeral meeting with its lobby, lock, hands and a kick still writes nothing.
		const loose = await make(next, maker.cookie, {
			mode: 'meeting',
			persistent: false,
			lobby: true
		});
		await back.join({ room: loose.room.id });
		await late.client.join({ invite: loose.invite.code });
		await back.say({
			type: 'lobby.admit',
			room: loose.room.id,
			ref: publicRef(late.guest.guestId)
		});
		await late.client.say({ type: 'hand.raise', room: loose.room.id });
		await back.say({ type: 'room.lock', room: loose.room.id, locked: true });
		const lateNumber = back
			.state(loose.room.id)
			?.members.find((one) => one.callsign === late.guest.callsign)?.member as number;
		await back.say({ type: 'member.kick', room: loose.room.id, member: lateNumber });
		expect(late.client.last).toEqual({ type: 'left', room: loose.room.id, reason: 'kicked' });
		expect(await rows('SELECT id FROM rooms')).toEqual([{ id: room }]);
		expect(await rows('SELECT count(*)::int AS n FROM room_invites')).toEqual([{ n: 1 }]);
	});

	it('checks as a release candidate that every open channel restores, changing nothing', async () => {
		const live = runtime();
		const maker = await person(live);
		await make(live, maker.cookie, { mode: 'walkie_talkie', persistent: true });
		const candidate = createRuntime(
			{ HOLLERKEY_SECRET: SECRET, DATABASE_URL: database },
			{ candidate: true }
		);
		running.push(candidate);
		const before = JSON.stringify(await rows('SELECT * FROM rooms, room_invites'));
		expect(await candidate.candidateChecks.rooms()).toBe(true);
		// A row this release cannot read fails it.
		await execute(database, `UPDATE rooms SET options = '[]'::jsonb`);
		expect(await candidate.candidateChecks.rooms()).toBe(false);
		await execute(
			database,
			`UPDATE rooms SET options = '{"floor": {"control": "single", "seconds": 60}, "lobby": false}'::jsonb`
		);
		expect(JSON.stringify(await rows('SELECT * FROM rooms, room_invites'))).toBe(before);
	});

	it('lets a burned guest’s channel live on for its other members, and names them nowhere', async () => {
		const live = runtime();
		await live.start();
		const maker = await person(live);
		const made = await make(live, maker.cookie, { mode: 'call', persistent: true });
		await maker.client.join({ room: made.room.id });
		const other = await person(live);
		await other.client.join({ invite: made.invite.code });
		expect((await send(live.api, 'DELETE', '/api/guest', maker.cookie)).status).toBe(204);
		expect(other.client.state(made.room.id)?.members).toHaveLength(1);
		expect(JSON.stringify(await rows('SELECT * FROM rooms, room_invites'))).not.toContain(
			maker.guest.guestId
		);
		expect(await rows('SELECT id FROM guests')).toEqual([{ id: other.guest.guestId }]);
	});
});
