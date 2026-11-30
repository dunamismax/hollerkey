// The room server on PostgreSQL: a guest's whole life through the API, what a
// start-up tidies, and a release candidate, which reads and never writes.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { migrate } from '../db/migrate.ts';
import { execute, resetDatabase, testDatabaseUrl } from '../db/testing.ts';
import { issueSession, readSession, SESSION_SECONDS } from './auth.ts';
import { createRuntime, type Runtime } from './runtime.ts';

const url = testDatabaseUrl();
const SECRET = 'a secret for the database tests';
const HOST = 'hollerkey.test';

describe.skipIf(!url)('the room server on PostgreSQL', () => {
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
	): Promise<Response> {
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

	/** Every row of every table, to compare before and after. */
	async function everything(): Promise<string> {
		const all: Record<string, unknown> = {};
		for (const table of [
			'guests',
			'rooms',
			'room_invites',
			'guest_relations',
			'voice_reports',
			'voice_suspensions'
		]) {
			all[table] = await rows(`SELECT * FROM ${table} ORDER BY 1, 2`);
		}
		return JSON.stringify(all);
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

	it('keeps a guest across a restart, and erases them when they burn their identity', async () => {
		const first = runtime();
		await first.start();
		const made = await send(first.api, 'POST', '/api/session');
		const guest: p.SessionResponse = await made.json();
		const cookie = made.headers.getSetCookie()[0].split(';')[0].slice('hk_session='.length);
		const guestId = readSession(first.site.secret, cookie, Date.now() / 1000)!.guestId;
		expect(await rows('SELECT id, callsign, deleted_at FROM guests')).toEqual([
			{ id: guestId, callsign: guest.callsign, deleted_at: null }
		]);
		const renamed = await send(first.api, 'PATCH', '/api/guest', cookie, { callsign: 'Night Owl' });
		expect(renamed.status).toBe(200);

		// Another process, as after a deploy: the cookie still opens the same guest.
		const second = runtime();
		await second.start();
		const back = await send(second.api, 'POST', '/api/session', cookie);
		expect(await back.json()).toEqual({ ref: guest.ref, callsign: 'Night Owl', created: false });

		// Someone else muted and reported them; all of it goes with them.
		const other = await send(second.api, 'POST', '/api/session');
		const otherRef = ((await other.json()) as p.SessionResponse).ref;
		const [{ id: otherId }] = await rows('SELECT id FROM guests WHERE id <> $1', [guestId]);
		await execute(
			database,
			`INSERT INTO guest_relations (guest_id, target_id, kind) VALUES ($2, $1, 'mute')`,
			[guestId, otherId]
		);
		await execute(
			database,
			`INSERT INTO voice_reports (reporter_id, target_id, room_id, reporter_network)
				VALUES ($2, $1, 'r_one', 'aa')`,
			[guestId, otherId]
		);
		await execute(
			database,
			`INSERT INTO voice_suspensions (guest_id, until) VALUES ($1, now() + interval '1 day')`,
			[guestId]
		);

		const burned = await send(second.api, 'DELETE', '/api/guest', cookie);
		expect(burned.status).toBe(204);
		expect(await rows('SELECT id FROM guests')).toEqual([{ id: otherId }]);
		for (const table of ['guest_relations', 'voice_reports', 'voice_suspensions']) {
			expect(await rows(`SELECT * FROM ${table}`), table).toEqual([]);
		}
		// The cookie opens nobody, on this server or the other.
		expect((await send(first.api, 'PATCH', '/api/guest', cookie, { callsign: 'Owl' })).status).toBe(
			401
		);
		const again = await send(second.api, 'POST', '/api/session', cookie);
		const next: p.SessionResponse = await again.json();
		expect(next.created).toBe(true);
		expect([guest.ref, otherRef]).not.toContain(next.ref);
	});

	it('finishes a burn a crash left half-done, and forgets guests whose sessions expired', async () => {
		const secret = Buffer.from(SECRET);
		const ids = ['g_halfburnedburned', 'g_expiredexpiredex', 'g_stillherestillhe'];
		await execute(
			database,
			`INSERT INTO guests (id, callsign, last_seen_at, deleted_at) VALUES
				($1, 'Half Burned', now(), now()),
				($2, 'Long Gone', now() - make_interval(secs => $4), NULL),
				($3, 'Still Here', now() - make_interval(secs => $5), NULL)`,
			[...ids, SESSION_SECONDS + 2 * 24 * 3600, SESSION_SECONDS - 3600]
		);
		const started = runtime();
		// Before the tidy, a half-burned guest already opens nothing.
		const cookie = issueSession(secret, ids[0], Date.now() / 1000);
		expect(
			(await send(started.api, 'PATCH', '/api/guest', cookie, { callsign: 'Owl' })).status
		).toBe(401);
		await started.start();
		expect(await rows('SELECT id FROM guests')).toEqual([{ id: ids[2] }]);
	});

	it('answers /healthz’s database check, and fails it when the database is away', async () => {
		const live = runtime();
		expect(Object.keys(live.checks)).toEqual(['database']);
		expect(await live.checks.database()).toBe(true);
		const away = createRuntime({
			HOLLERKEY_SECRET: SECRET,
			DATABASE_URL: 'postgresql://127.0.0.1:1/hollerkey_test'
		});
		running.push(away);
		await expect(away.checks.database()).rejects.toThrow();
	});

	it('checks a release candidate without changing a row', async () => {
		await execute(
			database,
			`INSERT INTO guests (id, callsign, last_seen_at, deleted_at) VALUES
				('g_halfburnedburned', 'Half Burned', now(), now()),
				('g_expiredexpiredex', 'Long Gone', now() - interval '2 years', NULL)`
		);
		const before = await everything();
		// A candidate is made and asked its checks, and never started.
		const candidate = runtime();
		expect(Object.keys(candidate.candidateChecks)).toEqual(['database', 'schema', 'rooms']);
		expect(await candidate.candidateChecks.database()).toBe(true);
		expect(await candidate.candidateChecks.schema()).toBe(true);
		expect(await candidate.candidateChecks.rooms()).toBe(true);
		expect(await everything()).toBe(before);
	});

	it('fails a candidate’s schema check when a table this release reads is missing', async () => {
		const candidate = runtime();
		await execute(database, 'ALTER TABLE voice_suspensions RENAME TO voice_suspensions_gone');
		try {
			await expect(candidate.candidateChecks.schema()).rejects.toThrow();
			expect(await candidate.candidateChecks.database()).toBe(true);
		} finally {
			await execute(database, 'ALTER TABLE voice_suspensions_gone RENAME TO voice_suspensions');
		}
	});
});
