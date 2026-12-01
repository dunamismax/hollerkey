// The iPhone and iPad app's voice engine and a page in one room (P5.3): the
// app's `VoiceSession` on this Mac (`hollerkey-voice-peer`, built from
// ios/HollerKeyKit with the Rust MLS member and str0m transport) and a browser
// on the room page's own client, through the real voice service. They share one
// MLS group whichever makes it, each hears the other's tone opened under the
// group's keys, and neither refuses a frame. The app sends a tone at its own
// frequency, so the page's loudest frequency proves it decoded the app's audio,
// and the app reports the page's the same way.
//
// macOS only: the engine is Swift and Apple's Opus. ios/voice-crossplay.sh
// (P5.6a) runs the app itself in the Simulator against all three engines.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { canTransform } from './browsers.ts';
import { expectSound, identity, join, newRoom, none, report, token } from './people.ts';
import { VOICE_URL } from './vite.config.ts';

const kit = fileURLToPath(new URL('../../../ios/HollerKeyKit/', import.meta.url));
const SECONDS = 10;

type NativeHeard = {
	member: number;
	frames: number;
	refused: Record<string, number>;
	decoded: number;
	rms: number;
	peakHz: number;
};
type NativeReport = {
	leaf: number;
	epoch: number;
	membersOk: boolean;
	code: string[];
	reached: boolean;
	sent: { frames: number; unsent: number };
	heard: NativeHeard[];
	/** Room members the app heard speaking as it reported (P4.3b's rings). */
	speaking: number[];
	/** Of what the app received, lost of expected and the jitter in ms (P4.3b's drawer). */
	loss: number;
	jitterMs: number;
};

const freq = (member: number) => 400 + 150 * member;

test.beforeAll(() => {
	test.skip(process.platform !== 'darwin', "the app's engine is built on macOS");
	// The Rust MLS member and transport the kit links, as ios/test.sh builds it.
	if (!existsSync(`${kit}../mls/swift/Frameworks/HollerKeyMLS.xcframework/Info.plist`)) {
		const framework = spawnSync(`${kit}../mls/build-apple.sh`, [], { stdio: 'inherit' });
		if (framework.status !== 0) throw new Error('ios/mls/build-apple.sh failed');
	}
	const built = spawnSync(
		'swift',
		['build', '--product', 'hollerkey-voice-peer', '-Xswiftc', '-warnings-as-errors'],
		{ cwd: kit, stdio: ['ignore', 'inherit', 'inherit'] }
	);
	if (built.status !== 0) throw new Error('swift build failed');
});

test.beforeEach(({ browserName }) => {
	test.skip(!canTransform(browserName), 'this build of the engine has no RTCRtpScriptTransform');
});

// The app joins `room` as `member`, and its report once it has listened.
function native(room: string, member: number, members: number[]) {
	const list = members.map((one) => `${one}:${identity(one).publicRef}`).join(',');
	const child = spawn(
		`${kit}.build/debug/hollerkey-voice-peer`,
		[VOICE_URL, room, token(room, member), list, String(SECONDS), String(freq(member))],
		{ stdio: ['ignore', 'pipe', 'inherit'] }
	);
	const lines: string[] = [];
	let waiting: (() => void) | null = null;
	createInterface({ input: child.stdout! }).on('line', (line) => {
		lines.push(line);
		waiting?.();
	});
	const next = (count: number) =>
		new Promise<Record<string, unknown>>((resolve, reject) => {
			const look = () => {
				if (lines.length >= count) resolve(JSON.parse(lines[count - 1]));
			};
			waiting = look;
			child.on('exit', () => {
				look();
				reject(new Error(`the app's engine exited: ${lines.join('\n')}`));
			});
			look();
		});
	return {
		joined: () => next(1),
		done: () => next(2) as Promise<unknown> as Promise<NativeReport>,
		kill: () => child.kill()
	};
}

for (const order of ['the page makes the group', 'the app makes the group'] as const) {
	test(`the app and a page hear each other, keyed from one group: ${order}`, async ({
		browser,
		browserName
	}) => {
		const room = newRoom();
		const members = [0, 7];
		let app: ReturnType<typeof native>;
		let person: Awaited<ReturnType<typeof join>>;
		if (order === 'the page makes the group') {
			person = await join(browser, room, 0, members);
			app = native(room, 7, members);
			const joined = await app.joined();
			expect(joined.error).toBeUndefined();
		} else {
			app = native(room, 7, members);
			const joined = await app.joined();
			expect(joined.error).toBeUndefined();
			expect(joined.leaf).toBe(0);
			person = await join(browser, room, 0, members);
		}
		try {
			// The page: one epoch with the app, the app's leaf heard as sound at the
			// app's own frequency, nothing refused.
			let page: Awaited<ReturnType<typeof report>> | null = null;
			await expect(async () => {
				page = await report(person, 1200);
				if (process.env.VOICE_DEBUG) {
					console.log(
						JSON.stringify({
							heard: page.heard,
							transforms: page.transforms,
							connection: page.connection
						})
					);
				}
				expect(page.membersOk).toBe(true);
				expect(page.code).toHaveLength(4);
				expect(page.connection).toEqual({ send: 'connected', recv: 'connected' });
				expect(page.heard).toHaveLength(1);
				const [heard] = page.heard;
				expectSound(heard, `the app at the page (${browserName})`);
				if (heard.peakHz !== null) expect(Math.abs(heard.peakHz - freq(7))).toBeLessThan(20);
				const sent = page.transforms.find(({ direction }) => direction === 'encrypt')!;
				expect(sent.frames).toBeGreaterThan(50);
				expect(sent.unsent).toBe(0);
				for (const one of page.transforms.filter(({ direction }) => direction === 'decrypt')) {
					expect(one.refused).toEqual(none);
				}
			}).toPass({ timeout: 30_000 });

			// The app: the same epoch, the page heard and decoded, nothing refused.
			const done = await app.done();
			expect(done.membersOk).toBe(true);
			expect(done.reached).toBe(true);
			expect(done.epoch).toBe(page!.epoch);
			// One safety code, word for word, in the app and the page (P4.3a).
			expect(done.code).toHaveLength(4);
			expect(done.code).toEqual(page!.code);
			expect(done.leaf).toBe(order === 'the app makes the group' ? 0 : 1);
			expect(done.sent.frames).toBeGreaterThan(100);
			expect(done.sent.unsent).toBe(0);
			expect(done.heard).toHaveLength(1);
			const [heard] = done.heard;
			expect(heard.member).toBe(0);
			expect(heard.frames).toBeGreaterThan(100);
			expect(heard.decoded).toBe(heard.frames);
			// Named, so a refusal says which (once at load 160, Firefox, build run 14).
			expect(Object.entries(heard.refused).filter(([, count]) => count > 0)).toEqual([]);
			expect(heard.rms).toBeGreaterThan(0.005);
			// The page's tone lights its ring in the app, and the app measures what it receives.
			expect(done.speaking).toEqual([0]);
			expect(done.loss).toBeGreaterThanOrEqual(0);
			expect(done.loss).toBeLessThan(0.05);
			expect(done.jitterMs).toBeGreaterThanOrEqual(0);
			expect(done.jitterMs).toBeLessThan(200);
			if (browserName === 'chromium' && process.platform === 'darwin') {
				// Chromium here sends the check page's tone, at the page's frequency.
				expect(Math.abs(heard.peakHz - freq(0))).toBeLessThan(20);
			}
		} finally {
			app.kill();
			await person.page.context().close();
		}
	});
}
