/**
 * Apply the Drizzle migrations in `web/drizzle/` (P0.2).
 *
 * On ubuntu-vm the migration login role has no rights of its own; it switches
 * to the owner with `SET ROLE` from `DB_OWNER_ROLE`, so every object is created
 * as the owner (`deploy/setup-database.sh`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate as drizzleMigrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Where Drizzle records applied migrations (its defaults). */
export const JOURNAL_SCHEMA = 'drizzle';
export const JOURNAL_TABLE = '__drizzle_migrations';

/** The migrations committed with the app. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../../../drizzle', import.meta.url));

/** Held while migrating, so two deploys cannot migrate at once ("HKdb"). */
export const ADVISORY_LOCK = 0x484b6462;

const ROLE_NAME = /^[a-z_][a-z0-9_]*$/;

export interface MigrateOptions {
	/** The role to `SET ROLE` to first, such as the owner on ubuntu-vm. */
	role?: string;
	/** The migrations folder; {@link MIGRATIONS_FOLDER} by default. */
	folder?: string;
}

export interface MigrateResult {
	/** The tags of the migrations that ran, oldest first. */
	applied: string[];
}

interface JournalEntry {
	tag: string;
	when: number;
}

function journalEntries(folder: string): JournalEntry[] {
	const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
		entries: JournalEntry[];
	};
	return journal.entries;
}

/** The newest `created_at` in Drizzle's journal, or null when nothing is recorded. */
async function lastApplied(client: pg.Client): Promise<number | null> {
	const table = await client.query<{ t: string | null }>('SELECT to_regclass($1) AS t', [
		`${JOURNAL_SCHEMA}.${JOURNAL_TABLE}`
	]);
	if (table.rows[0].t === null) return null;
	const result = await client.query<{ last: string | null }>(
		`SELECT max(created_at) AS last FROM "${JOURNAL_SCHEMA}"."${JOURNAL_TABLE}"`
	);
	const last = result.rows[0].last;
	return last === null ? null : Number(last);
}

/** `SET ROLE` to `role`, such as the owner on ubuntu-vm, after checking its name. */
export async function setRole(client: pg.Client, role: string): Promise<void> {
	if (!ROLE_NAME.test(role)) {
		throw new Error(`bad DB_OWNER_ROLE: ${JSON.stringify(role)}`);
	}
	await client.query(`SET ROLE "${role}"`);
}

/** Bring the database at `url` up to the newest migration. */
export async function migrate(url: string, options: MigrateOptions = {}): Promise<MigrateResult> {
	const folder = options.folder ?? MIGRATIONS_FOLDER;
	const client = new pg.Client({ connectionString: url, application_name: 'hollerkey-migrate' });
	await client.connect();
	try {
		if (options.role) await setRole(client, options.role);
		await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK]);
		try {
			const before = await lastApplied(client);
			await drizzleMigrate(drizzle({ client }), {
				migrationsFolder: folder,
				migrationsSchema: JOURNAL_SCHEMA,
				migrationsTable: JOURNAL_TABLE
			});
			const applied = journalEntries(folder)
				.filter((entry) => before === null || entry.when > before)
				.map((entry) => entry.tag);
			return { applied };
		} finally {
			await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK]);
		}
	} finally {
		await client.end();
	}
}
