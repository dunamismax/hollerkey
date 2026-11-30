import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, migrate } from './migrate.ts';
import { createDatabase, createPool, type Database } from './pool.ts';
import {
	guestRelations,
	guests,
	roomInvites,
	rooms,
	voiceReports,
	voiceSuspensions
} from './schema.ts';
import { execute, resetDatabase, testDatabaseUrl } from './testing.ts';
import { epochOf } from './time.ts';

const url = testDatabaseUrl();

/** The tables in `public`, sorted. */
async function tables(database: string): Promise<string[]> {
	const result = await execute(
		database,
		"SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
	);
	return result.rows.map((row) => row.tablename as string);
}

async function journal(database: string): Promise<{ hash: string; created_at: string }[]> {
	const result = await execute(
		database,
		'SELECT hash, created_at FROM drizzle.__drizzle_migrations'
	);
	return result.rows;
}

// Every migration in the folder, in order, and the tables they leave.
const JOURNAL = JSON.parse(
	readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')
) as {
	entries: { tag: string; when: number }[];
};
const MIGRATIONS = JOURNAL.entries.map(({ tag }) => tag);

// No table of messages, members or calls: none is kept (D-1, D-6).
const TABLES = [
	'guest_relations',
	'guests',
	'room_invites',
	'rooms',
	'voice_reports',
	'voice_suspensions'
];

describe.skipIf(!url)('migrations against PostgreSQL', () => {
	const database = url as string;

	beforeEach(async () => {
		await resetDatabase(database);
	});

	it('create the schema on an empty database, then have nothing left to do', async () => {
		expect(await migrate(database)).toEqual({ applied: MIGRATIONS });
		expect(await tables(database)).toEqual(TABLES);
		expect(await journal(database)).toHaveLength(MIGRATIONS.length);
		expect(await migrate(database)).toEqual({ applied: [] });
		expect(await journal(database)).toHaveLength(MIGRATIONS.length);
	});

	it('run once when two deploys migrate at the same time', async () => {
		const results = await Promise.all([migrate(database), migrate(database)]);
		expect(results.map((result) => result.applied.length).sort()).toEqual([0, MIGRATIONS.length]);
		expect(await journal(database)).toHaveLength(MIGRATIONS.length);
		expect(await tables(database)).toEqual(TABLES);
	});

	it('switch to the owner role first, as the deploy does', async () => {
		await expect(migrate(database, { role: 'owner; DROP TABLE guests' })).rejects.toThrow(
			/bad DB_OWNER_ROLE/
		);
		const me = (await execute(database, 'SELECT current_user AS name')).rows[0].name as string;
		const result = await migrate(database, { role: me });
		expect(result.applied).toEqual(MIGRATIONS);
		const owners = await execute(
			database,
			"SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname IN ('public', 'drizzle')"
		);
		expect(owners.rows).toEqual([{ tableowner: me }]);
	});

	it('follow search_path into another schema, as into app on ubuntu-vm', async () => {
		await execute(database, 'CREATE SCHEMA app');
		const elsewhere = new URL(database);
		elsewhere.searchParams.set('options', '-c search_path=app');
		try {
			await migrate(elsewhere.href);
			const found = await execute(
				database,
				"SELECT schemaname, count(*)::int AS n FROM pg_tables WHERE schemaname IN ('public', 'app') GROUP BY schemaname"
			);
			expect(found.rows).toEqual([{ schemaname: 'app', n: TABLES.length }]);
		} finally {
			await execute(database, 'DROP SCHEMA app CASCADE');
		}
	});

	describe('the schema', () => {
		let pool: ReturnType<typeof createPool>;
		let db: Database;

		beforeAll(() => {
			pool = createPool(database, { max: 2 });
			db = createDatabase(pool);
		});

		afterAll(async () => {
			await pool.end();
		});

		beforeEach(async () => {
			await migrate(database);
		});

		it('reads and writes rows through Drizzle', async () => {
			await db.insert(guests).values({ id: 'g1', callsign: 'Quiet Otter' });
			const [guest] = await db.select().from(guests).where(eq(guests.id, 'g1'));
			expect(guest).toMatchObject({ callsign: 'Quiet Otter', deletedAt: null });
			expect(guest.createdAt).toBeInstanceOf(Date);

			await db.insert(rooms).values({ id: 'r1', name: 'Base camp', mode: 'walkie_talkie' });
			const [room] = await db.select().from(rooms);
			expect(room).toMatchObject({
				mode: 'walkie_talkie',
				options: {},
				hostTokenHash: null,
				locked: false,
				status: 'open',
				expiresAt: null
			});

			await db
				.insert(roomInvites)
				.values({ roomId: 'r1', codeHash: 'a'.repeat(64), kind: 'permanent' });
			const invites = await db.query.roomInvites.findMany();
			expect(invites).toMatchObject([
				{ id: 1, kind: 'permanent', uses: 0, maxUses: null, spokenCodeHash: null, revokedAt: null }
			]);
		});

		it('reads a stored time whole, to the microsecond', async () => {
			await db.insert(guests).values({ id: 'g1', callsign: 'Quiet Otter' });
			await execute(
				database,
				"UPDATE guests SET created_at = '2026-11-30 12:00:00.123456+00' WHERE id = 'g1'"
			);
			const [row] = await db.select({ at: epochOf(guests.createdAt) }).from(guests);
			expect(row.at).toBe(1796040000.123456);
		});

		it('keeps the database checks', async () => {
			await db.insert(guests).values([
				{ id: 'g1', callsign: 'Quiet Otter' },
				// A callsign need not be anyone's alone.
				{ id: 'g2', callsign: 'Quiet Otter' }
			]);
			await db.insert(rooms).values({ id: 'r1', name: 'Base camp', mode: 'meeting' });
			const refused = async (query: Promise<unknown>, constraint: string) =>
				expect(query).rejects.toMatchObject({ cause: { constraint } });

			await refused(
				db.insert(rooms).values({ id: 'r2', name: 'Video room', mode: 'video' as 'call' }),
				'ck_rooms_mode'
			);
			const invite = { roomId: 'r1', codeHash: 'b'.repeat(64) };
			await refused(
				db.insert(roomInvites).values({ ...invite, kind: 'max_uses' }),
				'ck_room_invites_max_uses'
			);
			await refused(
				db.insert(roomInvites).values({ ...invite, kind: 'permanent', maxUses: 3 }),
				'ck_room_invites_max_uses'
			);
			await refused(
				db.insert(roomInvites).values({ ...invite, kind: 'max_uses', maxUses: 0 }),
				'ck_room_invites_max_uses_positive'
			);
			await refused(
				db.insert(roomInvites).values({ ...invite, kind: 'expiring' }),
				'ck_room_invites_expiring'
			);
			await db.insert(roomInvites).values({ ...invite, kind: 'max_uses', maxUses: 3 });
			await refused(
				db.insert(roomInvites).values({ ...invite, kind: 'permanent' }),
				'uq_room_invites_code_hash'
			);
			await refused(
				db
					.insert(roomInvites)
					.values({ roomId: 'gone', codeHash: 'c'.repeat(64), kind: 'permanent' }),
				'fk_room_invites_room_id_rooms'
			);

			await refused(
				db.insert(guestRelations).values({ guestId: 'g1', targetId: 'g1', kind: 'mute' }),
				'ck_guest_relations_not_self'
			);
			const report = { reporterId: 'g1', targetId: 'g2', roomId: 'r9', reporterNetwork: 'n1' };
			await db.insert(voiceReports).values(report);
			// One report of a person per room from each reporter.
			await refused(
				db.insert(voiceReports).values(report),
				'uq_voice_reports_reporter_id_target_id_room_id'
			);
			await refused(
				db.insert(voiceReports).values({ ...report, targetId: 'g1' }),
				'ck_voice_reports_not_self'
			);
		});

		it('erases everything about a guest with the guest, and a room’s invites with the room', async () => {
			await db.insert(guests).values([
				{ id: 'g1', callsign: 'Quiet Otter' },
				{ id: 'g2', callsign: 'Brave Heron' }
			]);
			await db.insert(guestRelations).values([
				{ guestId: 'g1', targetId: 'g2', kind: 'block' },
				{ guestId: 'g2', targetId: 'g1', kind: 'mute' }
			]);
			await db
				.insert(voiceReports)
				.values({ reporterId: 'g2', targetId: 'g1', roomId: 'r9', reporterNetwork: 'n1' });
			await db
				.insert(voiceSuspensions)
				.values({ guestId: 'g1', until: new Date(Date.now() + 60_000) });
			await db.delete(guests).where(eq(guests.id, 'g1'));
			expect(await db.select().from(guestRelations)).toEqual([]);
			expect(await db.select().from(voiceReports)).toEqual([]);
			expect(await db.select().from(voiceSuspensions)).toEqual([]);
			expect(await db.select({ id: guests.id }).from(guests)).toEqual([{ id: 'g2' }]);

			await db.insert(rooms).values({ id: 'r1', name: 'Base camp', mode: 'call' });
			await db
				.insert(roomInvites)
				.values({ roomId: 'r1', codeHash: 'd'.repeat(64), kind: 'permanent' });
			await db.delete(rooms).where(eq(rooms.id, 'r1'));
			expect(await db.select().from(roomInvites)).toEqual([]);
		});
	});
});
