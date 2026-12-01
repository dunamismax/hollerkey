import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER } from './migrate.ts';
import {
	checkTestDatabaseUrl,
	databaseName,
	retryRefused,
	runDatabases,
	runOfDatabase,
	testDatabaseUrl,
	withDatabaseName,
	workerDatabaseName
} from './testing.ts';

describe('the test database', () => {
	it('must have test in its name', () => {
		expect(checkTestDatabaseUrl('postgresql://localhost/hollerkey_test')).toBe(
			'postgresql://localhost/hollerkey_test'
		);
		expect(() => checkTestDatabaseUrl('postgresql://u:p@localhost:5432/hollerkey')).toThrow(
			/refusing to reset database "hollerkey"/
		);
		expect(databaseName('postgresql://u:p@127.0.0.1:5432/hollerkey_test?sslmode=disable')).toBe(
			'hollerkey_test'
		);
	});

	it('is skipped locally without the variable but required in CI', () => {
		expect(testDatabaseUrl({})).toBeUndefined();
		expect(() => testDatabaseUrl({ CI: 'true' })).toThrow(/must be set in CI/);
		expect(() =>
			testDatabaseUrl({ HOLLERKEY_TEST_DATABASE_URL: 'postgresql://localhost/hollerkey' })
		).toThrow(/must contain 'test'/);
	});
});

describe("a run's databases", () => {
	const base = 'postgresql://u:p@127.0.0.1:5432/hollerkey_test?sslmode=disable';

	it('are named after the base and the process, and keep test in every name', () => {
		const run = runDatabases(base, 4242);
		expect(run).toEqual({
			base,
			prefix: 'hollerkey_test_r4242',
			template: 'hollerkey_test_r4242_template'
		});
		expect(workerDatabaseName(run, '3')).toBe('hollerkey_test_r4242_w3');
		const worker = withDatabaseName(base, workerDatabaseName(run, 3));
		expect(worker).toBe('postgresql://u:p@127.0.0.1:5432/hollerkey_test_r4242_w3?sslmode=disable');
		expect(checkTestDatabaseUrl(worker)).toBe(worker);
		expect(() => runDatabases('postgresql://localhost/hollerkey', 1)).toThrow(
			/must contain 'test'/
		);
		expect(() => runDatabases(`postgresql://localhost/${'test'.repeat(14)}`, 1)).toThrow(
			/too long/
		);
	});

	it("are told apart from the base's other databases by their process", () => {
		expect(runOfDatabase(base, 'hollerkey_test_r4242_w3')).toBe(4242);
		expect(runOfDatabase(base, 'hollerkey_test_r17_template')).toBe(17);
		expect(runOfDatabase(base, 'hollerkey_test')).toBeNull();
		expect(runOfDatabase(base, 'hollerkey_test_r4242')).toBeNull();
		expect(runOfDatabase(base, 'hollerkey_r4242_w1')).toBeNull();
		expect(runOfDatabase(base, 'other_hollerkey_test_r4242_w1')).toBeNull();
		expect(runOfDatabase('postgresql://localhost/a.test', 'aXtest_r1_w1')).toBeNull();
	});
});

describe('the migrations', () => {
	const journal = JSON.parse(
		readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')
	) as { entries: { tag: string; when: number }[] };

	it('start from the initial schema and have a file for every journal entry', () => {
		const tags = journal.entries.map((entry) => entry.tag);
		expect(tags[0]).toBe('0000_initial');
		const files = readdirSync(MIGRATIONS_FOLDER).filter((name) => name.endsWith('.sql'));
		expect(files.sort()).toEqual(tags.map((tag) => `${tag}.sql`).sort());
		const whens = journal.entries.map((entry) => entry.when);
		expect(whens).toEqual([...whens].sort((a, b) => a - b));
	});

	it('never name a schema, so the tables follow search_path into app on ubuntu-vm', () => {
		for (const entry of journal.entries) {
			const sql = readFileSync(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), 'utf8');
			expect(sql, entry.tag).not.toMatch(/"public"\./);
		}
	});

	it('tries a drop again while another role is briefly connected, then gives up', async () => {
		const refused = Object.assign(new Error('permission denied to terminate process'), {
			code: '42501'
		});
		let calls = 0;
		const dropped = await retryRefused(
			async () => {
				calls += 1;
				if (calls < 3) throw refused;
				return 'dropped';
			},
			10,
			1
		);
		expect([dropped, calls]).toEqual(['dropped', 3]);
		calls = 0;
		await expect(
			retryRefused(
				async () => {
					calls += 1;
					throw refused;
				},
				4,
				1
			)
		).rejects.toBe(refused);
		expect(calls).toBe(4);
		// Any other failure is not waited out.
		calls = 0;
		const other = Object.assign(new Error('gone'), { code: '3D000' });
		await expect(
			retryRefused(async () => {
				calls += 1;
				throw other;
			})
		).rejects.toBe(other);
		expect(calls).toBe(1);
	});
});
