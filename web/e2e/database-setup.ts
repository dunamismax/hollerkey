import { migrate } from '../src/lib/server/db/migrate.ts';
import { resetDatabase, testDatabaseUrl } from '../src/lib/server/db/testing.ts';
import { SiteServer } from './server.ts';

/** Where the database tests find their server; unset when there is no test database. */
export const DATABASE_SITE_ENV = 'E2E_DATABASE_SITE_URL';
const PORT = Number(process.env.E2E_DATABASE_PORT ?? 8890);

// The tests of what the server keeps (e2e/database.e2e.ts) run against the real
// Node server on a disposable PostgreSQL database: HOLLERKEY_TEST_DATABASE_URL,
// emptied and migrated here. Vitest's database tests never touch that database
// itself, only clones of it, so the two may run on one machine; but do not run
// `pnpm e2e` twice at once. One server serves every browser project, as one
// serves every guest on the live site. Without the variable these tests are
// skipped locally; in CI it must be set.
//
// It runs after global-setup.ts, which builds the server.
export default async function databaseSetup() {
	const url = testDatabaseUrl();
	if (!url) return;
	await resetDatabase(url);
	await migrate(url);
	const server = new SiteServer(PORT, { databaseUrl: url });
	await server.start();
	process.env[DATABASE_SITE_ENV] = server.url;
	return () => server.stop();
}
