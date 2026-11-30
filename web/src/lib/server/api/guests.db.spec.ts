import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.ts';
import { createDatabase, createPool, type Database } from '../db/pool.ts';
import { execute, resetDatabase, testDatabaseUrl } from '../db/testing.ts';
import { DatabaseGuests } from './guests.ts';
import { guestStoreContract } from './guests.testing.ts';

const url = testDatabaseUrl();

describe.skipIf(!url)('with PostgreSQL', () => {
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
		await execute(database, 'TRUNCATE guests CASCADE');
	});
	afterAll(async () => {
		await pool.end();
	});

	guestStoreContract('guests in the database', async () => ({
		store: new DatabaseGuests(db),
		age: async (guestId, seconds) => {
			await execute(
				database,
				'UPDATE guests SET last_seen_at = now() - make_interval(secs => $2) WHERE id = $1',
				[guestId, seconds]
			);
		}
	}));

	it('stores a guest as an id, a callsign and two times, and nothing else', async () => {
		const store = new DatabaseGuests(db);
		const guest = await store.create();
		const { rows } = await execute(database, 'SELECT * FROM guests');
		expect(rows).toHaveLength(1);
		expect(Object.keys(rows[0]).sort()).toEqual([
			'callsign',
			'created_at',
			'deleted_at',
			'id',
			'last_seen_at'
		]);
		expect(rows[0]).toMatchObject({
			id: guest.guestId,
			callsign: guest.callsign,
			deleted_at: null
		});
	});

	it('erases what names a burned guest with them, on either side', async () => {
		const store = new DatabaseGuests(db);
		const [burned, other] = [await store.create(), await store.create()];
		await execute(
			database,
			`INSERT INTO guest_relations (guest_id, target_id, kind)
				VALUES ($1, $2, 'mute'), ($2, $1, 'block')`,
			[burned.guestId, other.guestId]
		);
		await execute(
			database,
			`INSERT INTO voice_reports (reporter_id, target_id, room_id, reporter_network)
				VALUES ($1, $2, 'r_one', 'aa'), ($2, $1, 'r_one', 'bb')`,
			[burned.guestId, other.guestId]
		);
		await execute(
			database,
			`INSERT INTO voice_suspensions (guest_id, until) VALUES ($1, now() + interval '1 day')`,
			[burned.guestId]
		);
		await store.markDeleted(burned.guestId);
		await store.erase(burned.guestId);
		for (const table of ['guest_relations', 'voice_reports', 'voice_suspensions']) {
			const { rows } = await execute(database, `SELECT count(*)::int AS n FROM ${table}`);
			expect(rows[0].n, table).toBe(0);
		}
		const { rows } = await execute(database, 'SELECT id FROM guests');
		expect(rows).toEqual([{ id: other.guestId }]);
	});
});
