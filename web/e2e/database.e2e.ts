import { WebSocket as NodeSocket } from 'ws';
import type { CreateRoomResponse, ServerMessage, SessionResponse } from '../src/lib/protocol-v1.ts';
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
	await page.goto('/style');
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
	await page.goto('/style');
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
			schema: 'ok',
			rooms: 'ok'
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

/** A socket from Node with a guest's cookie, and what it heard. */
async function nodeSocket(url: string, cookie: string) {
	const heard: ServerMessage[] = [];
	const socket = new NodeSocket(`${url.replace(/^http/, 'ws')}/ws`, {
		headers: { cookie, origin: url }
	});
	socket.on('message', (data) => heard.push(JSON.parse(String(data)) as ServerMessage));
	await new Promise((resolve, reject) => {
		socket.once('open', resolve);
		socket.once('error', reject);
	});
	socket.send(JSON.stringify({ type: 'hello', protocol: 1 }));
	return { socket, heard };
}

test('a Persistent Channel survives a restart of the server, and an ephemeral room leaves no row', async ({
	request
}, testInfo) => {
	const own = new SiteServer(sparePort(testInfo.parallelIndex), {
		databaseUrl: testDatabaseUrl()!
	});
	await own.start();
	try {
		const session = await request.post(`${own.url}/api/session`);
		const cookie = session.headers()['set-cookie'].split(';')[0];
		const headers = { cookie, origin: own.url };
		const ephemeral = await request.post(`${own.url}/api/rooms`, {
			headers,
			data: { mode: 'walkie_talkie', persistent: false }
		});
		expect(ephemeral.status()).toBe(201);
		const temporary = (await ephemeral.json()) as CreateRoomResponse;
		const response = await request.post(`${own.url}/api/rooms`, {
			headers,
			data: { mode: 'meeting', persistent: true }
		});
		expect(response.status()).toBe(201);
		const made = (await response.json()) as CreateRoomResponse;
		expect(
			await rows('SELECT id FROM rooms WHERE id = ANY($1)', [[temporary.room.id, made.room.id]])
		).toEqual([{ id: made.room.id }]);
		expect(
			await rows('SELECT count(*)::int AS n FROM room_invites WHERE room_id = $1', [
				temporary.room.id
			])
		).toEqual([{ n: 0 }]);

		const first = await nodeSocket(own.url, cookie);
		first.socket.send(JSON.stringify({ type: 'join', room: made.room.id, invite: null }));
		await expect.poll(() => first.heard.at(-1)?.type).toBe('room');
		first.socket.close();

		// Killed outright, as a crash would, and started again on the same database.
		await own.restart();
		const back = await nodeSocket(own.url, cookie);
		back.socket.send(JSON.stringify({ type: 'join', room: null, invite: made.invite.code }));
		await expect
			.poll(() => back.heard.at(-1))
			.toMatchObject({
				type: 'room',
				room: { id: made.room.id, name: made.room.name, mode: 'meeting', persistent: true }
			});
		back.socket.close();
		// The ephemeral room went with the process.
		const gone = await nodeSocket(own.url, cookie);
		gone.socket.send(JSON.stringify({ type: 'join', room: null, invite: temporary.invite.code }));
		await expect.poll(() => gone.heard.at(-1)).toMatchObject({ type: 'error', code: 'not_found' });
		gone.socket.close();
	} finally {
		await own.stop();
	}
});
