// Safety records on PostgreSQL (P2.5a): mutes and blocks, voice reports with
// the reporter's network as a keyed hash and never an address, the speaking
// suspension three of them make (Q-19), and a burned guest's rows gone with
// theirs.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { issueSession, publicRef } from './auth.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { migrate } from '../db/migrate.ts';
import { execute, resetDatabase, testDatabaseUrl } from '../db/testing.ts';
import { Client } from '../room/rooms.testing.ts';
import { VOICE_SUSPENSION_SECONDS } from './safety.ts';

const url = testDatabaseUrl();
const SECRET = 'a secret for the safety database tests';
const HOST = 'hollerkey.test';

describe.skipIf(!url)('safety records on PostgreSQL', () => {
	const database = url as string;
	const running: Runtime[] = [];

	function runtime(): Runtime {
		const made = createRuntime({ HOLLERKEY_SECRET: SECRET, DATABASE_URL: database });
		running.push(made);
		return made;
	}

	function send(
		made: Runtime,
		method: string,
		path: string,
		cookie: string,
		body?: unknown,
		peer = '203.0.113.7'
	) {
		return made.api(
			new Request(`https://${HOST}${path}`, {
				method,
				headers: { host: HOST, origin: `https://${HOST}`, cookie: `hk_session=${cookie}` },
				body: body === undefined ? null : JSON.stringify(body)
			}),
			{ peer }
		);
	}

	async function rows(sql: string, values: unknown[] = []) {
		return (await execute(database, sql, values)).rows as Record<string, unknown>[];
	}

	async function person(made: Runtime) {
		const guest = await made.site.guests.create();
		const cookie = issueSession(Buffer.from(SECRET), guest.guestId, Date.now() / 1000);
		return {
			guest,
			cookie,
			ref: publicRef(guest.guestId),
			client: await new Client(made.sockets, cookie).open()
		};
	}

	async function roomOf(
		made: Runtime,
		maker: Awaited<ReturnType<typeof person>>,
		...others: (typeof maker)[]
	) {
		const response = await send(made, 'POST', '/api/rooms', maker.cookie, {
			mode: 'call',
			persistent: false
		});
		const room = (await response.json()) as p.CreateRoomResponse;
		await maker.client.join({ room: room.room.id });
		for (const other of others) await other.client.join({ invite: room.invite.code });
		return room.room.id;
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

	it('keeps mutes and blocks, and drops them with a burned guest', async () => {
		const live = runtime();
		const a = await person(live);
		const b = await person(live);
		await roomOf(live, a, b);
		expect(
			(await send(live, 'PUT', `/api/relations/${b.ref}`, a.cookie, { kind: 'mute' })).status
		).toBe(204);
		expect(
			(await send(live, 'PUT', `/api/relations/${b.ref}`, a.cookie, { kind: 'block' })).status
		).toBe(204);
		expect(await rows('SELECT guest_id, target_id, kind FROM guest_relations')).toEqual([
			{ guest_id: a.guest.guestId, target_id: b.guest.guestId, kind: 'block' }
		]);
		expect(await live.site.safety.blocksInvolving(b.guest.guestId)).toEqual(
			new Set([a.guest.guestId])
		);
		await live.site.burn(b.guest.guestId);
		expect(await rows('SELECT * FROM guest_relations')).toEqual([]);
	});

	it('keeps reports with the network as a keyed hash, and suspends speaking after three apart', async () => {
		const live = runtime();
		const target = await person(live);
		const reporters = [await person(live), await person(live), await person(live)];
		const addresses = ['198.51.100.1', '198.51.100.2', '2001:db8:1:2::9'];
		for (const [at, reporter] of reporters.entries()) {
			const room = await roomOf(live, reporter, target);
			const response = await send(
				live,
				'POST',
				'/api/reports',
				reporter.cookie,
				{ room, ref: target.ref },
				addresses[at]
			);
			expect(response.status).toBe(204);
			// Once per person and room.
			await send(
				live,
				'POST',
				'/api/reports',
				reporter.cookie,
				{ room, ref: target.ref },
				addresses[at]
			);
		}
		const reports = await rows(
			'SELECT reporter_id, target_id, room_id, reporter_network FROM voice_reports ORDER BY id'
		);
		expect(reports).toHaveLength(3);
		const text = JSON.stringify(reports);
		for (const address of [...addresses, '198.51.100', '2001:db8:1:2'])
			expect(text).not.toContain(address);
		expect(new Set(reports.map((row) => row.reporter_network)).size).toBe(3);
		const [suspension] = await rows(
			'SELECT guest_id, extract(epoch FROM until - created_at)::int AS lasts FROM voice_suspensions'
		);
		expect(suspension).toMatchObject({ guest_id: target.guest.guestId });
		expect(Math.abs((suspension.lasts as number) - VOICE_SUSPENSION_SECONDS)).toBeLessThan(5);
		expect(
			await live.site.safety.speakingSuspendedUntil(target.guest.guestId, Date.now() / 1000)
		).not.toBeNull();
		// A burned target takes their reports and suspension with them.
		await live.site.burn(target.guest.guestId);
		expect(await rows('SELECT count(*)::int AS n FROM voice_reports')).toEqual([{ n: 0 }]);
		expect(await rows('SELECT count(*)::int AS n FROM voice_suspensions')).toEqual([{ n: 0 }]);
	});
});
