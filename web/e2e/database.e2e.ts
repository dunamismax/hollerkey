import type { SessionResponse } from '../src/lib/protocol-v1.ts';
import { execute, testDatabaseUrl } from '../src/lib/server/db/testing.ts';
import { DATABASE_SITE_ENV } from './database-setup.ts';
import { expect, sparePort, withCsp } from './fixtures.ts';
import { SiteServer } from './server.ts';

// What the server keeps (P0.3), against the real Node server on a disposable
// PostgreSQL database: a guest is one row, a burned identity leaves none, and a
// release candidate beside the live server reads the database and changes nothing.

const siteUrl = process.env[DATABASE_SITE_ENV];
const test = withCsp;
test.use({ baseURL: siteUrl });
test.skip(!siteUrl, 'needs HOLLERKEY_TEST_DATABASE_URL, a disposable PostgreSQL database');

async function rows(sql: string, values: unknown[] = []): Promise<Record<string, unknown>[]> {
	return (await execute(testDatabaseUrl()!, sql, values)).rows;
}

/** The guest id in a session cookie's value. */
const idIn = (cookie: string) => cookie.split('.')[1];

test('reports the database on /healthz', async ({ request }) => {
	const health = await request.get('/healthz');
	expect(health.status()).toBe(200);
	expect(await health.json()).toEqual({ status: 'ok', revision: null, database: 'ok' });
});

test('keeps a guest as one row, and erases it when they burn their identity', async ({
	page,
	context
}) => {
	await page.goto('/');
	const guest = await page.evaluate(
		async () => (await (await fetch('/api/session', { method: 'POST' })).json()) as SessionResponse
	);
	const guestId = idIn((await context.cookies())[0].value);
	expect(await rows('SELECT callsign, deleted_at FROM guests WHERE id = $1', [guestId])).toEqual([
		{ callsign: guest.callsign, deleted_at: null }
	]);

	await page.evaluate(() =>
		fetch('/api/guest', { method: 'PATCH', body: JSON.stringify({ callsign: 'Night Owl' }) })
	);
	expect(await rows('SELECT callsign FROM guests WHERE id = $1', [guestId])).toEqual([
		{ callsign: 'Night Owl' }
	]);

	// What others set against them goes with them.
	const other = await rows(
		`INSERT INTO guests (id, callsign) VALUES ('g_' || substr(md5(random()::text), 1, 16), 'Other One')
			RETURNING id`
	);
	await rows(`INSERT INTO guest_relations (guest_id, target_id, kind) VALUES ($1, $2, 'block')`, [
		other[0].id,
		guestId
	]);

	const burned = await page.evaluate(
		async () => (await fetch('/api/guest', { method: 'DELETE' })).status
	);
	expect(burned).toBe(204);
	expect(await rows('SELECT id FROM guests WHERE id = $1', [guestId])).toEqual([]);
	expect(
		await rows('SELECT * FROM guest_relations WHERE guest_id = $1 OR target_id = $1', [guestId])
	).toEqual([]);
	expect(await context.cookies()).toEqual([]);
});

test('a release candidate beside the live server checks the database and changes nothing', async ({
	page,
	context,
	request
}, testInfo) => {
	// A guest of the live server, who stays as they are throughout.
	await page.goto('/');
	const guest = await page.evaluate(
		async () => (await (await fetch('/api/session', { method: 'POST' })).json()) as SessionResponse
	);
	const guestId = idIn((await context.cookies())[0].value);
	// And a burn a crash left half-done, which only the live server may finish.
	const halfBurned = await rows(
		`INSERT INTO guests (id, callsign, deleted_at)
			VALUES ('g_' || substr(md5(random()::text), 1, 16), 'Half Burned', now()) RETURNING id`
	);
	const mine = [guestId, halfBurned[0].id];
	const snapshot = () =>
		rows(
			'SELECT id, callsign, last_seen_at, deleted_at FROM guests WHERE id = ANY($1) ORDER BY id',
			[mine]
		);
	const before = await snapshot();
	expect(before).toHaveLength(2);

	const candidate = new SiteServer(sparePort(testInfo.parallelIndex), {
		databaseUrl: testDatabaseUrl()!,
		candidate: true
	});
	await candidate.start();
	try {
		const health = await request.get(`${candidate.url}/healthz`);
		expect(health.status()).toBe(200);
		expect(await health.json()).toEqual({
			status: 'ok',
			revision: null,
			database: 'ok',
			schema: 'ok'
		});
		expect((await request.get(`${candidate.url}/api/config`)).status()).toBe(404);
		expect(await snapshot()).toEqual(before);
	} finally {
		await candidate.stop();
	}
	// The live server served throughout, and still knows its guest.
	const still = await page.evaluate(
		async () => (await (await fetch('/api/session', { method: 'POST' })).json()) as SessionResponse
	);
	expect(still).toEqual({ ...guest, created: false });
});
