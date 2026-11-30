// People in a room's voice on the real voice service (P1.5, ported from
// RiverMind Poker), one engine a project: they make and join the room's MLS
// group over voice signalling v1, key every frame from its epochs, and hear
// each other through mediasoup, on a page built as the site's client is and
// served under its CSP, through the site's own audio pipeline (room.ts here).
import { expect, test, type Browser } from '@playwright/test';
import { canCapture, canRenderAudio, canTransform } from './browsers.ts';
import {
	everyoneHearsEveryone,
	expectSound,
	identity,
	join,
	joining,
	newRoom,
	none,
	open,
	report,
	startVoice,
	stopVoice,
	token,
	type Person
} from './people.ts';
import { RESTART_PORT } from './vite.config.ts';

test.beforeEach(({ browserName }) => {
	test.skip(!canTransform(browserName), 'this build of the engine has no RTCRtpScriptTransform');
});

const close = async (people: Person[]) => {
	for (const person of people) await person.page.context().close();
};

// Playback's audio elements in a person's page (the check page keeps its own
// out of the document).
const audioInPage = (person: Person) =>
	person.page.evaluate(() =>
		[...document.querySelectorAll('body > audio')].map((element) => ({
			hidden: (element as HTMLAudioElement).hidden,
			inline: element.hasAttribute('playsinline')
		}))
	);

test('two people talk through the voice service, keyed from their group', async ({ browser }) => {
	const room = newRoom();
	const a = await join(browser, room, 0, [0, 4]);
	const b = await join(browser, room, 4, [0, 4]);
	const reports = await everyoneHearsEveryone([a, b]);
	// The first made the group at epoch 0; the second's join made epoch 1.
	expect(reports.map(({ leaf, epoch }) => ({ leaf, epoch }))).toEqual([
		{ leaf: 0, epoch: 1 },
		{ leaf: 1, epoch: 1 }
	]);
	await close([a, b]);
});

test('someone joins and leaves, and everyone moves to each new epoch without a gap', async ({
	browser
}) => {
	const room = newRoom();
	const a = await join(browser, room, 1, [1, 2, 6]);
	const b = await join(browser, room, 2, [1, 2, 6]);
	const two = await everyoneHearsEveryone([a, b]);
	const c = await join(browser, room, 6, [1, 2, 6]);
	const three = await everyoneHearsEveryone([a, b, c]);
	expect(three[0].epoch).toBe(2);
	expect(three[0].code).not.toEqual(two[0].code);
	// c leaves the room and closes the page: the service proposes their removal
	// and the lowest leaf commits it, so the two who stay move to a fourth epoch.
	for (const person of [a, b]) {
		await person.page.evaluate(
			(members) => window.room.members(members),
			[identity(1), identity(2)]
		);
	}
	await c.page.context().close();
	const after = await everyoneHearsEveryone([a, b]);
	expect(after[0].epoch).toBe(3);
	expect(after[0].code).not.toEqual(three[0].code);
	await close([a, b]);
});

test('a newcomer with the wrong Room Secret is told so, and the room carries on (P1.5)', async ({
	browser,
	browserName
}) => {
	const room = newRoom();
	const members = [0, 1, 2, 3, 4];
	const a = await join(browser, room, 0, members, { secret: 7 });
	const b = await join(browser, room, 1, members, { secret: 7 });
	const before = await everyoneHearsEveryone([a, b]);
	expect(before[0].epoch).toBe(1);
	// A secret that is not the room's, then none at all: the members refuse the
	// join, the service goes back to epoch 1, and the newcomer's room ends.
	for (const [member, secret] of [
		[2, 8],
		[3, undefined]
	] as const) {
		const page = await open(browser);
		const options = joining(browserName, room, member, members, { secret });
		// The join may fail outright, or the room may end just after it.
		const failed = await page.evaluate(
			(given) =>
				window.room.join(given).then(
					() => null,
					(error: Error & { code?: number }) => error.code ?? error.message
				),
			options
		);
		if (failed === null) {
			await expect
				.poll(async () => (await report({ page, member })).closed, { timeout: 15_000 })
				.toBe(4412);
		} else expect(failed).toBe(4412);
		await page.context().close();
	}
	const after = await everyoneHearsEveryone([a, b]);
	expect(after[0].epoch).toBe(1);
	expect(after[0].code).toEqual(before[0].code);
	for (const mine of after) expect(mine.refusedCommits).toBe(2);
	// Someone with the room's secret joins, and everyone moves on together.
	const c = await join(browser, room, 4, members, { secret: 7 });
	const three = await everyoneHearsEveryone([a, b, c]);
	expect(three[0].epoch).toBe(2);
	await close([a, b, c]);
});

test('a mute stops that person’s audio at the service, from the start and when it changes', async ({
	browser
}) => {
	const room = newRoom();
	const members = [0, 1, 2];
	const a = await join(browser, room, 0, members);
	const b = await join(browser, room, 1, members);
	// c has muted b before: b's audio never reaches c's page.
	const c = await join(browser, room, 2, members, { muted: [identity(1).publicRef] });
	const packets = async (listener: Person, from: Person) => {
		const mine = await report(listener);
		const leaf = (await report(from)).leaf;
		return mine.heard.find((one) => one.leaf === leaf)!;
	};
	await expect(async () => {
		expect((await packets(a, b)).packetsReceived).toBeGreaterThan(50);
		expect((await packets(c, a)).packetsReceived).toBeGreaterThan(50);
	}).toPass({ timeout: 30_000 });
	expect(await packets(c, b)).toMatchObject({
		publicRef: identity(1).publicRef,
		muted: true,
		packetsReceived: 0
	});
	await a.page.evaluate((ref) => window.room.mute(ref, true), identity(1).publicRef);
	await a.page.waitForTimeout(300);
	const stopped = (await packets(a, b)).packetsReceived;
	await a.page.waitForTimeout(1500);
	expect((await packets(a, b)).packetsReceived - stopped).toBeLessThan(5);
	await a.page.evaluate((ref) => window.room.mute(ref, false), identity(1).publicRef);
	await c.page.evaluate((ref) => window.room.mute(ref, false), identity(1).publicRef);
	await expect(async () => {
		expect((await packets(a, b)).packetsReceived - stopped).toBeGreaterThan(25);
		expect((await packets(c, b)).packetsReceived).toBeGreaterThan(25);
	}).toPass({ timeout: 30_000 });
	await close([a, b, c]);
});

test('a walkie-talkie key left up sends nothing and holds no speaker’s place; pressed, it is heard', async ({
	browser
}) => {
	const room = newRoom();
	const a = await join(browser, room, 0, [0, 1], { sending: false });
	const b = await join(browser, room, 1, [0, 1]);
	const fromA = async () => (await report(b)).heard.find(({ leaf }) => leaf === 0);
	await expect.poll(async () => (await report(a)).paused, { timeout: 30_000 }).toBe(true);
	await expect.poll(async () => (await fromA())?.packetsReceived ?? -1).toBe(0);
	expect(await a.page.evaluate(() => window.room.setSending(true))).toBeNull();
	expect((await report(a)).paused).toBe(false);
	await expect(async () => expectSound((await report(b, 1200)).heard[0], 'a keyed up')).toPass({
		timeout: 30_000
	});
	await close([a, b]);
});

test('Playback plays each voice at its own volume and place, and lights its speaking ring', async ({
	browser,
	browserName
}) => {
	const room = newRoom();
	// Chromium's fake microphone on Linux sends short beeps with silence
	// between, and a ring measured every 100 ms can miss a voice's beeps for
	// the whole wait (CI run 46509515354 failed so, twice running; half of the
	// runs in Docker did). A tone speaks all the time, as Chromium on macOS
	// already sends here.
	const steady = browserName === 'chromium' ? { source: 'tone' as const } : {};
	const a = await join(browser, room, 0, [0, 1, 2], { playback: true });
	const b = await join(browser, room, 1, [0, 1, 2], steady);
	const c = await join(browser, room, 2, [0, 1, 2], steady);
	await everyoneHearsEveryone([a, b, c]);
	// The person's click, as on the room page.
	await a.page.locator('body').click();
	const mine = await report(a);
	// Chromium cancels echo only on what a peer connection plays, so its mix
	// goes through the loopback; Firefox and WebKit play the graph directly.
	// Where a graph stops rendering (Playwright's WebKit can, once it captures:
	// browsers.ts), each voice plays from its own element instead.
	const modes = {
		chromium: ['loopback'],
		firefox: canRenderAudio(browserName) ? ['direct'] : ['elements'],
		webkit: ['direct', 'elements']
	}[browserName]!;
	await expect
		.poll(async () => modes.includes((await report(a)).playback!), { timeout: 10_000 })
		.toBe(true);
	const mode = (await report(a)).playback;
	console.log(`[${browserName}] playback: ${mode}`);
	expect(mine.heard.map(({ gain }) => gain)).toEqual([1, 1]);
	// Each voice's element is in the page, hidden and inline, with the loopback's
	// beside them: out of the document, an iPhone may not play one (RiverMind `bebbdeb`).
	expect(await audioInPage(a)).toEqual(
		Array.from({ length: mode === 'loopback' ? 3 : 2 }, () => ({ hidden: true, inline: true }))
	);
	// Both rings light: they are speaking all the time.
	await expect
		.poll(async () => (await report(a)).heard.map(({ speaking }) => speaking), { timeout: 10_000 })
		.toEqual([true, true]);
	// A volume of 0 silences one voice and its ring; 200% doubles the other (in the graph).
	await a.page.evaluate(() => window.room.setVolume(1, 0));
	await a.page.evaluate(() => window.room.setVolume(2, 2));
	const set = await report(a);
	expect(set.heard.map(({ gain }) => gain)).toEqual(mode === 'elements' ? [0, 1] : [0, 2]);
	if (mode !== 'elements') {
		// Each voice in its own place, and all in the middle with spatial playback off.
		await a.page.evaluate(() => {
			window.room.setPan(1, -0.7);
			window.room.setPan(2, 0.7);
		});
		expect((await report(a)).heard.map(({ pan }) => pan)).toEqual([
			expect.closeTo(-0.7),
			expect.closeTo(0.7)
		]);
		await a.page.evaluate(() => window.room.setSpatial(false));
		expect((await report(a)).heard.map(({ pan }) => pan)).toEqual([0, 0]);
	}
	await close([a, b, c]);
});

test('with no Web Audio, each voice plays from its own element, its ring lit from WebRTC’s statistics', async ({
	browser
}) => {
	const room = newRoom();
	const a = await join(browser, room, 0, [0, 1], { playback: true, noWebAudio: true });
	const b = await join(browser, room, 1, [0, 1]);
	await everyoneHearsEveryone([a, b]);
	await a.page.locator('body').click();
	expect((await report(a)).playback).toBe('elements');
	await expect
		.poll(async () => (await report(a)).heard.map(({ speaking }) => speaking), { timeout: 10_000 })
		.toEqual([true]);
	// An element plays at 100% at most, and not at all at 0.
	await a.page.evaluate(() => window.room.setVolume(1, 2));
	expect((await report(a)).heard[0].gain).toBe(1);
	await a.page.evaluate(() => window.room.setVolume(1, 0));
	expect((await report(a)).heard[0].gain).toBe(0);
	// The voice's element is in the page while it is heard, and gone when it leaves.
	expect(await audioInPage(a)).toEqual([{ hidden: true, inline: true }]);
	await b.page.evaluate(() => window.room.leave());
	await expect.poll(() => audioInPage(a), { timeout: 10_000 }).toEqual([]);
	await close([a, b]);
});

test('the noise gate passes a voice over its threshold and nothing under it, at the preset’s bitrate', async ({
	browser,
	browserName
}) => {
	test.skip(
		browserName === 'webkit' || !canRenderAudio(browserName),
		'Playwright’s WebKit stops rendering Web Audio once it captures, and Firefox with no sound device never starts it (browsers.ts)'
	);
	const room = newRoom();
	// a sends a tone at -43 dBFS through the gate at sensitivity 0 (-30 dBFS),
	// at the low preset's 24 kbps.
	const a = await join(browser, room, 0, [0, 1], {
		source: 'tone',
		webAudio: true,
		level: 0.01,
		gate: 0,
		bitrate: 24_000
	});
	const b = await join(browser, room, 1, [0, 1]);
	const heardOfA = async (ms: number) => (await report(b, ms)).heard[0];
	await expect.poll(async () => (await report(a)).maxBitrate, { timeout: 30_000 }).toBe(24_000);
	expect((await report(a)).gateOpen).toBe(false);
	await expect.poll(async () => (await heardOfA(0))?.packetsReceived ?? 0).toBeGreaterThan(0);
	// Shut: what b hears of a is silence (DTX sends a frame now and then).
	const shut = await heardOfA(1200);
	if (shut.rms !== null) expect(shut.rms).toBeLessThan(0.001);
	const energy = shut.energy;
	await b.page.waitForTimeout(1000);
	expect((await heardOfA(0)).energy - energy).toBeLessThan(0.00001);
	// More sensitive (-70 dBFS): it opens, and b hears the tone.
	await a.page.evaluate(() => window.room.setSensitivity(1));
	await expect.poll(async () => (await report(a)).gateOpen).toBe(true);
	await expect(async () => {
		const open = await heardOfA(1200);
		if (open.rms !== null) expect(open.rms).toBeGreaterThan(0.003);
		else expect(open.energy - energy).toBeGreaterThan(0.00001);
	}).toPass({ timeout: 15_000 });
	await close([a, b]);
});

test('RNNoise and the gate load under the site’s CSP and carry a voice', async ({
	browser,
	browserName
}) => {
	test.skip(
		browserName === 'webkit' || !canRenderAudio(browserName),
		'Playwright’s WebKit stops rendering Web Audio once it captures, and Firefox with no sound device never starts it (browsers.ts)'
	);
	const violations: string[] = [];
	const room = newRoom();
	const page = await open(browser);
	page.on('console', (message) => {
		if (/Content.Security.Policy|CSP/i.test(message.text())) violations.push(message.text());
	});
	await page.evaluate(
		(given) => window.room.join(given),
		joining(browserName, room, 0, [0, 1], {
			source: canCapture(browserName) ? 'capture' : 'tone',
			webAudio: true,
			denoise: true,
			gate: 1
		})
	);
	const a = { page, member: 0 };
	const b = await join(browser, room, 1, [0, 1]);
	expect((await report(a)).denoising).toBe(true);
	await everyoneHearsEveryone([a, b]);
	expect(violations).toEqual([]);
	await close([a, b]);
});

test('after the voice service restarts, everyone is back in a new group within 5 seconds, mutes kept', async ({
	browser
}) => {
	let service = await startVoice(RESTART_PORT);
	try {
		await restartCheck(browser, async () => {
			await stopVoice(service);
			service = await startVoice(RESTART_PORT);
		});
	} finally {
		await stopVoice(service);
	}
});

async function restartCheck(browser: Browser, restart: () => Promise<void>): Promise<void> {
	const room = newRoom();
	const members = [0, 1, 2];
	const people: Person[] = [];
	for (const [member, muted] of [
		[0, []],
		[1, []],
		[2, [1]]
	] as [number, number[]][]) {
		const page = await open(browser);
		await page.exposeFunction('voiceToken', async () => token(room, member));
		const options = joining(browser.browserType().name(), room, member, members, {
			url: `ws://127.0.0.1:${RESTART_PORT}/voice`,
			refresh: true,
			muted: muted.map((one) => identity(one).publicRef)
		});
		await page.evaluate((given) => window.room.join(given), options);
		people.push({ page, member });
	}
	// Everyone hears everyone, except that c has b muted.
	const together = async (unlike: string[] | null) => {
		const reports = await Promise.all(people.map((person) => report(person)));
		const [first] = reports;
		for (const [index, mine] of reports.entries()) {
			expect(mine.connected).toBe(true);
			expect(mine.epoch).toBe(first.epoch);
			expect(mine.code).toEqual(first.code);
			const others = reports.filter((other) => other !== mine).map((other) => other.leaf);
			expect(mine.heard.map(({ leaf }) => leaf)).toEqual(others.sort((a, b) => a! - b!));
			for (const heard of mine.heard) {
				const fromB = heard.publicRef === identity(1).publicRef;
				if (index === 2 && fromB) expect(heard).toMatchObject({ muted: true, packetsReceived: 0 });
				else expect(heard.packetsReceived).toBeGreaterThan(10);
			}
			// Everyone rejoins at once, so a newcomer can be handed a few frames sealed
			// before it joined, under an epoch it never holds: those it must refuse.
			for (const one of mine.transforms.filter(({ direction }) => direction === 'decrypt')) {
				expect({ ...one.refused, 'unknown-key': 0 }).toEqual(none);
				expect(one.refused['unknown-key']).toBeLessThan(50);
			}
		}
		if (unlike) expect(first.code).not.toEqual(unlike);
		return first.code;
	};
	let code: string[] = [];
	await expect(async () => {
		code = await together(null);
	}).toPass({ timeout: 30_000 });
	const started = performance.now();
	await restart();
	await expect(async () => {
		await together(code);
	}).toPass({ timeout: 10_000, intervals: [100] });
	const back = performance.now() - started;
	console.log(
		`[${browser.browserType().name()}] back together ${Math.round(back)} ms after the restart began`
	);
	expect(back).toBeLessThan(5000);
	await close(people);
}

test('a page with a token that is not genuine gets no voice', async ({ browser }) => {
	const room = newRoom();
	const page = await open(browser);
	const options = joining(browser.browserType().name(), room, 3, [3]);
	options.token = options.token.slice(0, -1) + (options.token.endsWith('0') ? '1' : '0');
	const failed = await page.evaluate(
		(given) =>
			window.room.join(given).then(
				() => 'joined',
				(error: Error) => error.message
			),
		options
	);
	expect(failed).toBe('hello refused: bad-token');
	await page.context().close();
});
