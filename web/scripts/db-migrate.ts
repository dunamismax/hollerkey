// Apply the Drizzle migrations in drizzle/ to DATABASE_URL (P0.2). With
// DB_OWNER_ROLE set, it first switches to that role with SET ROLE, as the
// deploy does on ubuntu-vm with /etc/web-apps/hollerkey/migration.env. Exits
// non-zero on any failure.
//
//   DATABASE_URL=postgresql://localhost/hollerkey pnpm db:migrate
//
// `pnpm build` also bundles it as build/migrate.js, which plain Node runs from
// a release with no node_modules: `node build/migrate.js` reads the release's
// drizzle/ beside build/, as it reads web/drizzle/ from scripts/.

import { resolve } from 'node:path';
import { migrate } from '../src/lib/server/db/migrate.ts';
import { databaseUrl } from '../src/lib/server/db/pool.ts';

const role = process.env.DB_OWNER_ROLE || undefined;

try {
	const result = await migrate(databaseUrl(), {
		role,
		folder: resolve(import.meta.dirname, '..', 'drizzle')
	});
	console.log(
		result.applied.length ? `Applied ${result.applied.join(', ')}.` : 'The database is up to date.'
	);
} catch (error) {
	// The message, never the error itself: its fields can hold the connection's address.
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
