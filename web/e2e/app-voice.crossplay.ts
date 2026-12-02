// The browsers' side of the app's voice cross-play (P5.6a), run by ios/voice-crossplay.sh beside the app's VoiceCrossPlayUITests in
// the Simulator. It starts the site as the live host runs it (voice-site.ts), with the
// voice service from the source and a listener at the SFU that holds no key
// (voice/check/tap-server.ts); puts a person in Chromium, Firefox and WebKit in one
// room, makes it from the console in Chromium; writes the room's code, its fragment and
// the three callsigns for the script to hand the app; then watches the app join and
// does each mode's part, and writes what it saw for the script to hold against what the
// app printed. It ends when the script says the app is done.
//
//   CROSSPLAY_MODE        call | ptt | psk | unreachable | interruption | controls
//   CROSSPLAY_PORT        the proxy's port; the Node server, the voice service and the
//                         listener take the next three
//   CROSSPLAY_ROOM_FILE   where to write the room for the app
//   CROSSPLAY_RESULTS     where to write what the browsers saw
//   CROSSPLAY_DONE_FILE   made by the script once the app's test has ended
//
// Chromium's microphone is a Web Audio tone (its fake device hangs on macOS); Firefox's
// is its fake stream; WebKit's is its mock microphone, and it makes no AudioContext while
// it captures (voice/check/browsers.ts), so it is not asked what it hears.
import { existsSync, writeFileSync } from 'node:fs';
import {
	chromium,
	expect,
	firefox,
	test,
	webkit,
	type Browser,
	type BrowserContext,
	type Page
} from '@playwright/test';
import { LAYOUT, TAG_BYTES, decodeHeader, partsOf } from '../src/lib/voice/sframe.ts';
import { fromBase64 } from '../src/lib/voice/signalling.ts';
import { launch } from '../voice/check/browsers.ts';
import type { TapCapture } from '../voice/check/tap-server.ts';
import {
	MICROPHONE,
	callsignOf,
	joinVoice,
	memberRow,
	newChannel,
	safetyCode
} from './voice-people.ts';
import { VoiceSite } from './voice-site.ts';

type Mode = 'call' | 'ptt' | 'psk' | 'unreachable' | 'interruption' | 'controls';
const mode = (process.env.CROSSPLAY_MODE ?? 'call') as Mode;
const base = Number(process.env.CROSSPLAY_PORT ?? 4387);
const ports = { proxy: base, web: base + 1, voice: base + 2 };
const tapPort = base + 3;

test.skip(!process.env.CROSSPLAY_ROOM_FILE, 'run by ios/voice-crossplay.sh');
test.setTimeout(12 * 60_000);

type Engine = 'chromium' | 'firefox' | 'webkit';
type Person = { engine: Engine; browser: Browser; context: BrowserContext; page: Page };

async function personIn(engine: Engine): Promise<Person> {
	const browser = await { chromium, firefox, webkit }[engine].launch(launch[engine]);
	const context = await browser.newContext({
		// Firefox allows the microphone through its launch settings (browsers.ts).
		permissions: engine === 'firefox' ? [] : ['microphone'],
		viewport: { width: 390, height: 844 }
	});
	// RNNoise off: it takes a steady tone for noise (its own checks are voice:check's).
	await context.addInitScript(() => {
		try {
			localStorage.setItem('hollerkey.voice', JSON.stringify({ denoise: false }));
		} catch {
			// no storage: the default holds
		}
	});
	if (engine === 'chromium') await context.addInitScript(MICROPHONE);
	return { engine, browser, context, page: await context.newPage() };
}

/** Every person's code, once they all show the same one other than `not`. */
async function shared(people: Person[], not: string[] = []): Promise<string> {
	let codes: string[] = [];
	await expect
		.poll(
			async () => {
				codes = await Promise.all(people.map(({ page }) => safetyCode(page)));
				return codes.every((code) => code === codes[0]) && !not.includes(codes[0]);
			},
			{ timeout: 120_000, intervals: [500] }
		)
		.toBe(true);
	return codes[0];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the listener kept: per producer, its packets, senders, and any not sealed. */
async function tapped(): Promise<
	{ producer: string; packets: number; senders: number[]; unsealed: number; extensions: string[] }[]
> {
	const captures = (await (await fetch(`http://127.0.0.1:${tapPort}/tap`)).json()) as TapCapture[];
	return captures.map(({ producer, packets, extensions }) => {
		const senders = new Set<number>();
		let unsealed = 0;
		for (const { payload } of packets) {
			const bytes = fromBase64(payload)!;
			const header = decodeHeader(bytes);
			const parts = header && partsOf(LAYOUT, header.kid);
			if (!header || !parts || bytes.length < header.length + TAG_BYTES) {
				unsealed += 1;
				continue;
			}
			senders.add(parts.sender);
		}
		return { producer, packets: packets.length, senders: [...senders], unsealed, extensions };
	});
}

test(`the app and three browsers in one room: ${mode}`, async () => {
	const site = new VoiceSite(0, {
		ports,
		tapPort,
		// Listening on loopback alone and announcing an address nobody answers at:
		// signalling works, and no audio reaches the media server, over UDP or TCP.
		voiceEnv:
			mode === 'unreachable'
				? { VOICE_LISTEN_IPS: '127.0.0.1', VOICE_ANNOUNCED_ADDRESS: '192.0.2.1' }
				: {}
	});
	await site.start();
	const people: Person[] = [];
	const results: Record<string, unknown> = { mode };
	try {
		for (const engine of ['chromium', 'firefox', 'webkit'] as const) {
			people.push(await personIn(engine));
		}
		const [chrome, fox, kit] = people;

		// Chromium makes the room from the console; the others open its link.
		if (mode === 'call' || mode === 'controls') {
			await chrome.page.goto(site.url);
			await chrome.page.getByRole('button', { name: /Start Group Call/ }).click();
			await chrome.page.waitForURL(/\/r\/[A-Za-z0-9_-]+/);
		} else {
			await newChannel(chrome.page, site.url, mode === 'psk');
		}
		const link = new URL(chrome.page.url());
		for (const one of [fox, kit]) await one.page.goto(link.href);
		for (const one of people) await expect(one.page.getByTestId('member')).toHaveCount(3);
		const names = await Promise.all(people.map(({ page }) => callsignOf(page)));
		if (mode !== 'unreachable') {
			for (const one of people) await joinVoice(one.page);
			results.before = await shared(people);
		}

		writeFileSync(
			process.env.CROSSPLAY_ROOM_FILE!,
			JSON.stringify({
				server: site.url,
				code: link.pathname.split('/').pop(),
				fragment: link.hash.replace(/^#/, ''),
				names
			})
		);

		// The app comes into the room.
		await expect(chrome.page.getByTestId('member')).toHaveCount(4, { timeout: 180_000 });
		const others = new RegExp(
			names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
		);
		const appRow = (page: Page) => page.getByTestId('member').filter({ hasNotText: others });
		const appName =
			// Someone else's callsign is a button that opens their sheet (P3.3a), not a span.
			((await appRow(chrome.page).getByTestId('member-open').textContent()) ?? '').trim();
		results.appName = appName;

		if (mode !== 'unreachable') {
			// The group with the app in it: one code everywhere, a new one.
			results.withApp = await shared(people, [results.before as string]);
		}

		if (mode === 'call' || mode === 'psk') {
			// Firefox hears the app, decrypted from the group's keys.
			await expect(appRow(fox.page)).toHaveAttribute('data-speaking', 'true', {
				timeout: 90_000
			});
			results.heardAppAt = Date.now();
		}

		if (mode === 'call') {
			// Time for the app to show the group's code first: it works its code out
			// after it is heard, and a WebKit gone sooner leaves it only the next one.
			await sleep(10_000);
			// WebKit leaves voice: the group moves on without it, the app with it.
			await kit.page.getByTestId('leave-voice').click();
			await expect(kit.page.locator('main')).toHaveAttribute('data-phase', 'out');
			results.afterLeave = await shared([chrome, fox], [results.withApp as string]);
			// Then the app leaves voice and the room.
			await expect(chrome.page.getByTestId('member')).toHaveCount(3, { timeout: 300_000 });
			results.afterApp = await shared([chrome, fox], [results.afterLeave as string]);
		}

		if (mode === 'ptt') {
			// The app latched: it is on the air, and Firefox hears it.
			await expect(chrome.page.getByTestId('callout')).toHaveText(`${appName} is on the air.`, {
				timeout: 120_000
			});
			await expect(appRow(fox.page)).toHaveAttribute('data-speaking', 'true', {
				timeout: 30_000
			});
			results.heardAppAt = Date.now();
			// Clear again, Chromium holds its key for fifteen seconds: the app hears it,
			// and its own key is busy meanwhile.
			await expect(chrome.page.getByTestId('callout')).toHaveText('Channel clear.', {
				timeout: 60_000
			});
			const key = (await chrome.page.getByTestId('talk-key').boundingBox())!;
			await chrome.page.mouse.move(key.x + key.width / 2, key.y + key.height / 2);
			await chrome.page.mouse.down();
			await expect(chrome.page.getByTestId('callout')).toHaveText('You are on the air.');
			results.chromiumOnAirAt = Date.now();
			await expect(memberRow(fox.page, names[0])).toHaveAttribute('data-speaking', 'true', {
				timeout: 30_000
			});
			await sleep(15_000);
			await chrome.page.mouse.up();
			await expect(chrome.page.getByTestId('callout')).toHaveText('Channel clear.');
			await expect(chrome.page.getByTestId('member')).toHaveCount(3, { timeout: 300_000 });
		}

		if (mode === 'psk') {
			await expect(chrome.page.getByTestId('member')).toHaveCount(3, { timeout: 300_000 });
		}

		if (mode === 'unreachable') {
			// The app is told voice cannot connect, and stays: nobody here sees it leave.
			results.inRoom = true;
		}

		if (mode === 'interruption' || mode === 'controls') {
			// What Firefox hears of the app, four times a second, until the app is done:
			// the script lays it beside the app's steps.
			const timeline: { t: number; speaking: boolean; voice: string | null }[] = [];
			while (!existsSync(process.env.CROSSPLAY_DONE_FILE!)) {
				const row = appRow(fox.page);
				if ((await row.count()) === 1) {
					timeline.push({
						t: Date.now(),
						speaking: (await row.getAttribute('data-speaking')) === 'true',
						voice: await row.getAttribute('data-voice')
					});
				}
				await sleep(250);
			}
			results.timeline = timeline;
			results.firefoxCodeAfter = await safetyCode(fox.page);
		}

		while (!existsSync(process.env.CROSSPLAY_DONE_FILE!)) await sleep(500);
		if (mode !== 'unreachable') results.tap = await tapped();
	} finally {
		writeFileSync(process.env.CROSSPLAY_RESULTS!, JSON.stringify(results, null, 1));
		for (const one of people) await one.browser.close();
		await site.stop();
	}
});
