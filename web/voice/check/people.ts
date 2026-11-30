// What the voice checks that put people in a room share (room.check.ts, P1.5,
// ported from RiverMind Poker): their identities and tokens, a person's page,
// joining, a page's report, the check that everyone hears everyone, and a
// voice service of a check's own (room.check.ts, P1.5; the tap, recovery and
// PSK checks, P1.6).
import { spawn, type ChildProcess } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';
import { publicRef } from '../../src/lib/server/api/auth.ts';
import { issueToken, voiceKey } from '../../src/lib/server/voice/tokens.ts';
import type { Identity } from '../../src/lib/voice/group.ts';
import { launch, canCapture } from './browsers.ts';
import type { JoinOptions, RoomReport } from './room.ts';
import { ORIGIN, VOICE_SECRET, VOICE_URL } from './vite.config.ts';

export const key = voiceKey(new TextEncoder().encode(VOICE_SECRET));
export const identity = (member: number): Identity => ({
	publicRef: publicRef(`g_check-member-${member}`),
	member
});
export const token = (room: string, member: number) =>
	issueToken(key, { room, ...identity(member) }, Date.now() / 1000);
let rooms = 0;
export const newRoom = () => `check-${process.pid}-${(rooms += 1)}`;

export type Person = { page: Page; member: number };

// A person's page. WebKit lets one page of a browser capture at a time, so a
// WebKit person has a browser of their own (browsers.ts).
// `address` may carry a fragment, and `watch` sees the page before it loads
// (psk.check.ts).
export async function open(
	browser: Browser,
	address = '/room.html',
	watch?: (page: Page) => void
): Promise<Page> {
	const engine = browser.browserType().name();
	const own = engine === 'webkit' ? await browser.browserType().launch(launch.webkit) : null;
	const context = await (own ?? browser).newContext(
		engine === 'firefox' ? {} : { permissions: ['microphone'] }
	);
	const page = await context.newPage();
	page.on('close', () => void own?.close());
	if (process.env.VOICE_DEBUG) {
		page.on('console', (message) => console.log(`[room] ${message.text()}`));
		page.on('pageerror', (error) => console.log(`[room] ${error}`));
	}
	watch?.(page);
	await page.goto(address);
	await expect(page.locator('body')).toHaveAttribute('data-room', 'ready');
	return page;
}

// Someone joins a room's voice: a fake microphone where the engine's works
// here and a tone where it does not. Only Chromium is given Web Audio; the
// others are judged by WebRTC's statistics (browsers.ts).
export function joining(
	engine: string,
	room: string,
	member: number,
	members: number[],
	extra: Partial<JoinOptions> = {}
): JoinOptions {
	return {
		url: VOICE_URL,
		room,
		token: token(room, member),
		members: members.map(identity),
		source: canCapture(engine) ? 'capture' : 'tone',
		freq: 400 + 150 * member,
		webAudio: engine === 'chromium',
		...extra
	};
}

export async function join(
	browser: Browser,
	room: string,
	member: number,
	members: number[],
	extra: Partial<JoinOptions> = {}
): Promise<Person> {
	const page = await open(browser);
	const options = joining(browser.browserType().name(), room, member, members, extra);
	await page.evaluate((given) => window.room.join(given), options);
	return { page, member };
}

export const report = (person: Person, listenMs = 0): Promise<RoomReport> =>
	person.page.evaluate((ms) => window.room.report(ms), listenMs);

export const none = {
	malformed: 0,
	'unknown-key': 0,
	'stale-epoch': 0,
	'wrong-sender': 0,
	tampered: 0,
	replayed: 0
};

// What a listener heard of one stream was real audio, mostly not concealed.
export function expectSound(heard: RoomReport['heard'][number], label: string): void {
	if (heard.rms !== null) expect(heard.rms, `${label}: rms`).toBeGreaterThan(0.005);
	else expect(heard.energy, `${label}: energy`).toBeGreaterThan(0.0001);
	expect(heard.totalSamplesReceived, `${label}: samples`).toBeGreaterThan(24_000);
	expect(heard.concealedSamples / heard.totalSamplesReceived, label).toBeLessThan(0.5);
}

// Everyone is on one epoch with one safety code, hears everyone else's audio
// opened under the group's keys, and refused nothing.
export async function everyoneHearsEveryone(people: Person[]): Promise<RoomReport[]> {
	let reports: RoomReport[] = [];
	await expect(async () => {
		reports = await Promise.all(people.map((person) => report(person, 1200)));
		const [first] = reports;
		expect(first.epoch).not.toBeNull();
		for (const mine of reports) {
			expect(mine.epoch).toBe(first.epoch);
			expect(mine.code).toEqual(first.code);
			expect(mine.code).toHaveLength(4);
			expect(mine.membersOk).toBe(true);
			expect(mine.connection).toEqual({ send: 'connected', recv: 'connected' });
			const others = reports.filter((other) => other !== mine).map((other) => other.leaf);
			expect(mine.heard.map(({ leaf }) => leaf)).toEqual(others.sort((a, b) => a! - b!));
			for (const heard of mine.heard) expectSound(heard, `leaf ${heard.leaf} at leaf ${mine.leaf}`);
			const sent = mine.transforms.find(({ direction }) => direction === 'encrypt')!;
			expect(sent.frames).toBeGreaterThan(50);
			expect(sent.unsent).toBe(0);
			for (const one of mine.transforms.filter(({ direction }) => direction === 'decrypt')) {
				expect(one.refused, `${one.id} at leaf ${mine.leaf}`).toEqual(none);
			}
			expect(mine.refused).toEqual([]);
		}
	}).toPass({ timeout: 60_000 });
	return reports;
}

// A voice service of a check's own on `port`, from the source as the config
// starts the other, or a test build of it (`script`, such as tap-server.ts),
// with more of its environment (`env`). What it prints is kept (`outputOf`),
// for a check that reads its log (psk.check.ts).
const printed = new WeakMap<ChildProcess, string[]>();
export const outputOf = (child: ChildProcess): string => (printed.get(child) ?? []).join('');

export async function startVoice(
	port: number,
	script = '../server.ts',
	env: Record<string, string> = {}
): Promise<ChildProcess> {
	const lan = Object.values(networkInterfaces())
		.flat()
		.find((address) => address?.family === 'IPv4' && !address.internal)?.address;
	const child = spawn(process.execPath, [path.resolve(import.meta.dirname, script)], {
		env: {
			...process.env,
			PORT: String(port),
			HOLLERKEY_SECRET: VOICE_SECRET,
			VOICE_ORIGINS: ORIGIN,
			VOICE_MEDIA_PORT: '0',
			VOICE_WORKERS: '1',
			VOICE_LISTEN_IPS: ['127.0.0.1', ...(lan ? [lan] : [])].join(','),
			...env
		},
		stdio: ['ignore', 'pipe', 'pipe']
	});
	const lines: string[] = [];
	printed.set(child, lines);
	for (const stream of [child.stdout, child.stderr]) {
		stream?.setEncoding('utf8');
		stream?.on('data', (chunk: string) => {
			lines.push(chunk);
			if (process.env.VOICE_DEBUG) process.stdout.write(chunk);
		});
	}
	const health = `http://127.0.0.1:${port}/healthz`;
	await expect
		.poll(
			() =>
				fetch(health).then(
					(response) => response.ok,
					() => false
				),
			{ timeout: 30_000 }
		)
		.toBe(true);
	return child;
}

export async function stopVoice(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) return;
	const exited = new Promise((resolve) => child.once('exit', resolve));
	child.kill('SIGTERM');
	await exited;
}
