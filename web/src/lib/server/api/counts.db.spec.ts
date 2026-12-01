import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.ts';
import { createDatabase, createPool, type Database } from '../db/pool.ts';
import { execute, resetDatabase, testDatabaseUrl } from '../db/testing.ts';
import { storedCounts } from './counts.ts';

const url = testDatabaseUrl();

describe.skipIf(!url)("the owner's stored counts, with PostgreSQL (P6.2)", () => {
	const database = url as string;
	let pool: ReturnType<typeof createPool>;
	let db: Database;

	beforeAll(async () => {
		await resetDatabase(database);
		await migrate(database);
		pool = createPool(database);
		db = createDatabase(pool);
	});
	beforeEach(async () => {
		await execute(database, 'TRUNCATE guests, rooms CASCADE');
	});
	afterAll(async () => {
		await pool.end();
	});

	it('counts guests, channels, reports and suspensions, in all and in the last day', async () => {
		expect(await storedCounts(db)).toEqual({
			guests: 0,
			guests_new_day: 0,
			guests_seen_day: 0,
			channels: 0,
			channels_used_day: 0,
			reports_day: 0,
			suspended: 0
		});
		await execute(
			database,
			`INSERT INTO guests (id, callsign, created_at, last_seen_at, deleted_at) VALUES
				('g_aaaaaaaaaaaaaaaa', 'A', now(), now(), NULL),
				('g_bbbbbbbbbbbbbbbb', 'B', now() - interval '3 days', now(), NULL),
				('g_cccccccccccccccc', 'C', now() - interval '3 days', now() - interval '2 days', NULL),
				('g_dddddddddddddddd', 'D', now(), now(), now())`
		);
		await execute(
			database,
			`INSERT INTO rooms (id, name, mode, created_at, last_active_at, status) VALUES
				('r_aaaaaaaaaaaaaaaa', 'Channel One 1', 'walkie_talkie', now(), now(), 'open'),
				('r_bbbbbbbbbbbbbbbb', 'Channel Two 2', 'meeting', now(), now() - interval '5 days', 'open'),
				('r_cccccccccccccccc', 'Channel Three 3', 'call', now(), now(), 'closed')`
		);
		await execute(
			database,
			`INSERT INTO voice_reports (reporter_id, target_id, room_id, reporter_network, created_at) VALUES
				('g_aaaaaaaaaaaaaaaa', 'g_bbbbbbbbbbbbbbbb', 'r_aaaaaaaaaaaaaaaa', repeat('ab', 32), now()),
				('g_cccccccccccccccc', 'g_bbbbbbbbbbbbbbbb', 'r_aaaaaaaaaaaaaaaa', repeat('cd', 32), now() - interval '2 days')`
		);
		await execute(
			database,
			`INSERT INTO voice_suspensions (guest_id, until) VALUES
				('g_bbbbbbbbbbbbbbbb', now() + interval '1 hour'),
				('g_cccccccccccccccc', now() - interval '1 hour')`
		);
		expect(await storedCounts(db)).toEqual({
			guests: 3,
			guests_new_day: 1,
			guests_seen_day: 2,
			channels: 2,
			channels_used_day: 1,
			reports_day: 1,
			suspended: 1
		});
	});
});
