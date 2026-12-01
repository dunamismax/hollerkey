import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ask } from '../scripts/counts.ts';
import type { SiteCounts } from '../src/lib/server/api/counts.ts';
import { createRuntime } from '../src/lib/server/api/runtime.ts';
import { createAdmin, listenAdmin } from './admin.ts';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()!();
});

function scratch(): string {
	const dir = mkdtempSync(join(tmpdir(), 'hk-admin-'));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

describe("the owner's admin socket (P6.2)", () => {
	it('answers the counts on a socket only its own user may open, and nothing else', async () => {
		const runtime = createRuntime({});
		cleanups.push(() => runtime.close());
		const server = createAdmin(() => runtime.counts());
		const socket = join(scratch(), 'admin.sock');
		await listenAdmin(server, socket);
		cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
		expect(statSync(socket).mode & 0o777).toBe(0o600);

		const { status, body } = await ask(socket, '/counts');
		expect(status).toBe(200);
		const counts = body as SiteCounts;
		expect(counts.rooms).toMatchObject({ walkie_talkie: 0, call: 0, meeting: 0, members: 0 });
		// No database and no voice service here: neither is counted, and nothing fails.
		expect(counts.stored).toBeNull();
		expect(counts.voice).toBeNull();
		expect(counts.now).toBeGreaterThanOrEqual(counts.since);
		expect((await ask(socket, '/rooms')).status).toBe(404);
	});

	it('takes the place of a socket left by a server that stopped, and of nothing else', async () => {
		const dir = scratch();
		const stale = join(dir, 'stale.sock');
		const first = createAdmin(async () => ({}) as SiteCounts);
		await listenAdmin(first, stale);
		// A server killed without closing leaves its socket file behind.
		await new Promise<void>((resolve) => first.close(() => resolve()));
		writeFileSync(join(dir, 'plain'), 'not a socket');
		const second = createAdmin(async () => ({ errors: 0 }) as SiteCounts);
		await listenAdmin(second, stale);
		cleanups.push(() => new Promise<void>((resolve) => second.close(() => resolve())));
		expect((await ask(stale, '/counts')).body).toEqual({ errors: 0 });
		await expect(
			listenAdmin(
				createAdmin(async () => ({}) as SiteCounts),
				join(dir, 'plain')
			)
		).rejects.toThrow();
	});

	it('reads the voice service as unreachable when it does not answer', async () => {
		const runtime = createRuntime({ HOLLERKEY_VOICE_URL: 'http://127.0.0.1:9' });
		cleanups.push(() => runtime.close());
		expect((await runtime.counts()).voice).toBe('unreachable');
	});
});
