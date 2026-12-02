import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import {
	fragmentOf,
	fromBase64Url,
	normalizePassphrase,
	pskFromLink,
	pskFromPassphrase,
	pskIdOf,
	toBase64Url
} from '../src/lib/voice/psk.ts';
import { expect, test } from '@playwright/test';
import {
	callsignOf,
	joinVoice,
	memberRow,
	newChannel,
	person,
	sameCode,
	violations,
	type Record
} from './voice-people.ts';
import { VoiceSite } from './voice-site.ts';

// The Walkie-Talkie screen's voice (P3.2), through the real room page: the
// built Node server and voice service behind a proxy doing Caddy's part
// (voice-site.ts). Two people in two browser contexts open a channel, join its
// voice, read the same four-word safety code, and hear each other: a tone sent
// on one page lights its speaker's ring on the other, from the audio the other
// decrypted. The key, the floor and a hidden page are driven as a person
// drives them. Then the Room Secret, in a `#k=` link and as a spoken
// passphrase, is searched for in everything the pages send and receive, print,
// and what both servers log (moved here from psk.check.ts, P1.6).
//
// Chromium only: its microphone is a Web Audio tone here (its fake device hangs
// on macOS), and the same pipeline in Firefox and WebKit is `pnpm voice:check`'s.

test.describe.configure({ mode: 'serial', timeout: 150_000 });
test.skip(({ browserName }) => browserName !== 'chromium', 'voice through the room page: Chromium');
test.use({
	launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] }
});

let site: VoiceSite;
// eslint-disable-next-line no-empty-pattern
test.beforeAll(async ({}, testInfo) => {
	test.setTimeout(120_000);
	site = new VoiceSite(testInfo.parallelIndex);
	await site.start();
});
test.afterAll(async () => {
	await site?.stop();
});

test('two people talk on a channel through the room page: codes, floor, rings, keys and a hidden page', async ({
	browser
}) => {
	const alice = await person(browser);
	const bob = await person(browser);
	try {
		const link = await newChannel(alice.page, site.url);
		await bob.page.goto(link);
		await expect(bob.page.getByTestId('member')).toHaveCount(2);
		await joinVoice(alice.page);
		await joinVoice(bob.page);
		const code = await sameCode(alice.page, bob.page);
		expect(code.split(' ')).toHaveLength(4);
		const aliceName = await callsignOf(alice.page);
		const bobName = await callsignOf(bob.page);

		// The unified safety + telemetry sheet (P3.4, P5B.2): opened from the top LCD
		// Encrypted · Signal pill; shows the safety code, Room Secret status, who holds
		// the keys, and live connection telemetry in one sheet.
		await alice.page.getByTestId('safety-toggle').click();
		await expect(alice.page.getByTestId('safety-code')).toHaveText(code);
		await expect(alice.page.getByTestId('psk-status')).toContainText('No Room Secret');
		const leaves = alice.page.getByTestId('leaves');
		await expect(leaves).toContainText('2 people');
		await leaves.locator('summary').click();
		await expect(alice.page.getByTestId('leaf')).toHaveCount(2);
		await expect(alice.page.getByTestId('leaf').filter({ hasText: aliceName })).toContainText(
			'You'
		);
		await expect(alice.page.getByTestId('leaf').filter({ hasText: bobName })).toHaveCount(1);
		await expect(alice.page.locator('[data-testid="leaf"][data-stranger="true"]')).toHaveCount(0);
		await expect(alice.page.getByTestId('stranger-warning')).toHaveCount(0);
		await expect(alice.page.getByTestId('telemetry-cipher')).toContainText(
			'AES_128_GCM_SHA256_128'
		);
		await expect(alice.page.getByTestId('telemetry-epoch')).toHaveText(/^\s*\d+ \(leaf \d+\)\s*$/);
		await expect(alice.page.getByTestId('telemetry-psk')).toHaveText('None');
		await expect(alice.page.getByTestId('telemetry-transport')).toHaveText(/^\s*(UDP|TCP)\s*$/);
		await expect(alice.page.getByTestId('telemetry-rtt')).toHaveText(/^\s*\d+ ms\s*$/);
		await expect(alice.page.getByTestId('telemetry-loss')).toHaveText(/^\s*\d+\.\d%\s*$/);
		expect(
			(
				await new AxeBuilder({ page: alice.page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
					.analyze()
			).violations
		).toEqual([]);
		// Closed, it leaves the key clear.
		await alice.page.getByTestId('safety-close').click();
		await expect(alice.page.getByTestId('safety-sheet')).toBeHidden();
		await expect(alice.page.getByTestId('safety-toggle')).toHaveAttribute('aria-expanded', 'false');

		// The settings drawer (P3.4): a change applies at once to the voice she is in, and is kept.
		await alice.page.getByTestId('settings-toggle').click();
		const drawer = alice.page.getByRole('region', { name: 'Settings' });
		await expect(drawer.getByTestId('voice-settings')).toBeVisible();
		await drawer.getByTestId('setting-preset').selectOption('studio');
		await drawer.getByTestId('setting-spatial').uncheck();
		await drawer.getByTestId('setting-beep').click();
		const kept = await alice.page.evaluate(() =>
			JSON.parse(localStorage.getItem('hollerkey.voice') ?? '{}')
		);
		expect(kept).toMatchObject({ preset: 'studio', spatial: false });
		const drawerFound = await new AxeBuilder({ page: alice.page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(drawerFound.violations).toEqual([]);
		await alice.page.keyboard.press('Escape');
		await expect(drawer).toBeHidden();

		// Confirm the unified sheet reflects the Studio 96 kbps bitrate update.
		await alice.page.getByTestId('safety-toggle').click();
		await expect(alice.page.getByTestId('telemetry-bitrate')).toHaveText('96 kbps');
		await alice.page.keyboard.press('Escape');
		await expect(alice.page.getByTestId('safety-sheet')).toBeHidden();

		// Everyone at once (P3.3b): a tile each, and the spatial toggle. Her own lamp is
		// her connection's; Bob's waits until his audio has reached her.
		await expect(memberRow(alice.page, aliceName).getByTestId('quality-lamp')).toHaveAttribute(
			'data-quality',
			/^(good|fair|poor)$/
		);
		await expect(memberRow(alice.page, bobName).getByTestId('quality-lamp')).toHaveAttribute(
			'data-quality',
			'none'
		);
		await alice.page.getByTestId('people-toggle').click();
		const people = alice.page.getByRole('region', { name: 'Everyone here' });
		await expect(people.getByTestId('person-tile')).toHaveCount(2);
		await expect(people.getByTestId('spatial-toggle')).toHaveAttribute('aria-pressed', 'false');
		await people.getByTestId('spatial-toggle').click();
		await expect(people.getByTestId('spatial-toggle')).toHaveAttribute('aria-pressed', 'true');
		expect(
			await alice.page.evaluate(
				() => JSON.parse(localStorage.getItem('hollerkey.voice') ?? '{}').spatial
			)
		).toBe(true);
		expect(
			(
				await new AxeBuilder({ page: alice.page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
					.analyze()
			).violations
		).toEqual([]);
		await alice.page.keyboard.press('Escape');
		await expect(people).toBeHidden();

		// The screen in voice passes axe (WCAG 2.2 AA).
		const found = await new AxeBuilder({ page: alice.page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(found.violations).toEqual([]);

		// The status panel keeps both its lines at every width: the unified Encrypted · Signal
		// pill never wraps, and the line that says who is on the air is never cut.
		await expect(alice.page.getByTestId('quality')).toHaveText(
			/^\s*(Encrypted · )?(good|fair|poor)\s*$/
		);
		for (const width of [320, 356, 360, 375, 388, 390, 412, 430, 440, 768]) {
			await alice.page.setViewportSize({ width, height: 844 });
			const panel = await alice.page.evaluate(async () => {
				// Two frames: the panel's container queries have settled.
				await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
				const part = (id: string) => document.querySelector(`[data-testid="${id}"]`)!;
				const whole = (el: Element) =>
					el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
				return {
					callout: whole(part('callout')),
					lamps: whole(part('lamps')),
					pill: whole(part('safety-toggle'))
				};
			});
			expect(panel, `${width}px wide`).toEqual({
				callout: true,
				lamps: true,
				pill: true
			});
		}
		await alice.page.setViewportSize({ width: 390, height: 844 });

		// Nobody keyed: nothing is heard.
		await expect(memberRow(bob.page, aliceName)).toHaveAttribute('data-speaking', 'false');

		// Alice holds the key: the floor is hers, and Bob hears her tone.
		const key = alice.page.getByTestId('talk-key');
		const box = (await key.boundingBox())!;
		const before = (await bob.page.getByTestId('talk-key').boundingBox())!;
		await alice.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await alice.page.mouse.down();
		await expect(alice.page.locator('main')).toHaveAttribute('data-talk', 'transmitting');
		await expect(alice.page.getByTestId('callout')).toHaveText('You are on the air.');
		await expect(alice.page.getByTestId('floor-timer')).toHaveText(/^\d+s$/);
		await expect(memberRow(bob.page, aliceName)).toHaveAttribute('data-speaking', 'true', {
			timeout: 15_000
		});
		await expect(bob.page.getByTestId('callout')).toHaveText(`${aliceName} is on the air.`);
		await expect(bob.page.getByTestId('lamp-rx').locator('.ui-lamp')).toHaveClass(/lit/);

		// Bob keys up meanwhile: busy, and nothing of his is sent.
		await bob.page.keyboard.down('Space');
		await expect(bob.page.locator('main')).toHaveAttribute('data-talk', 'busy');
		await bob.page.keyboard.up('Space');
		await expect(bob.page.locator('main')).toHaveAttribute('data-talk', 'receiving');
		await expect(memberRow(alice.page, bobName)).toHaveAttribute('data-speaking', 'false');
		// The key and the controls never moved under the finger.
		expect(await bob.page.getByTestId('talk-key').boundingBox()).toEqual(before);

		// Alice lets go: the channel clears, and her ring goes out on Bob's page.
		await alice.page.mouse.up();
		await expect(bob.page.getByTestId('callout')).toHaveText('Channel clear.');
		await expect(memberRow(bob.page, aliceName)).toHaveAttribute('data-speaking', 'false', {
			timeout: 10_000
		});

		// Bob holds V: Alice hears him.
		await bob.page.keyboard.down('v');
		await expect(bob.page.locator('main')).toHaveAttribute('data-talk', 'transmitting');
		await expect(memberRow(alice.page, bobName)).toHaveAttribute('data-speaking', 'true', {
			timeout: 15_000
		});
		// Heard, his lamp says how well his audio reaches her (P3.3b).
		await expect(memberRow(alice.page, bobName).getByTestId('quality-lamp')).toHaveAttribute(
			'data-quality',
			/^(good|fair|poor)$/,
			{ timeout: 15_000 }
		);
		// His page is hidden while he talks: the key and the floor go at once.
		await bob.page.evaluate(() => {
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(bob.page.locator('main')).toHaveAttribute('data-talk', 'standby');
		await expect(alice.page.getByTestId('callout')).toHaveText('Channel clear.');
		await bob.page.keyboard.up('v');

		// Latched by a slide up the key, then let go by a tap.
		await bob.page.evaluate(() => {
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		const bobKey = (await bob.page.getByTestId('talk-key').boundingBox())!;
		const x = bobKey.x + bobKey.width / 2;
		const y = bobKey.y + bobKey.height / 2;
		await bob.page.mouse.move(x, y);
		await bob.page.mouse.down();
		await bob.page.mouse.move(x, y - 80, { steps: 6 });
		await bob.page.mouse.up();
		await expect(bob.page.locator('main')).toHaveAttribute('data-talk', 'transmitting');
		await expect(bob.page.getByTestId('talk-key')).toContainText('Latched');
		await bob.page.mouse.move(x, y);
		await bob.page.mouse.down();
		await bob.page.mouse.up();
		await expect(bob.page.locator('main')).toHaveAttribute('data-talk', 'standby');

		// Listening only, then leaving voice: the room stays.
		await bob.page.getByTestId('listen-toggle').click();
		await expect(memberRow(alice.page, bobName)).toHaveAttribute('data-voice', 'listening');
		await bob.page.getByTestId('leave-voice').click();
		await expect(bob.page.locator('main')).toHaveAttribute('data-phase', 'out');
		await expect(memberRow(alice.page, bobName)).toHaveAttribute('data-voice', 'out');
		await expect(alice.page.getByTestId('member')).toHaveCount(2);

		// Switching live to Group Call replaces the round PTT key with the Speaker Stage and Mute dock (P5B.2).
		await alice.page.getByTestId('host-toggle').click();
		await alice.page.getByTestId('mode-call').click();
		await alice.page.getByTestId('host-close').click();
		await expect(alice.page.getByTestId('speaker-stage')).toBeVisible();
		await expect(alice.page.getByTestId('talk-key')).toHaveCount(0);
		await alice.page.getByTestId('mute-toggle').click();
		await expect(alice.page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'true');
		await alice.page.getByTestId('mute-toggle').click();
		await expect(alice.page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'false');
		expect(
			(
				await new AxeBuilder({ page: alice.page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
					.analyze()
			).violations
		).toEqual([]);

		// The phone's screen holds it all, with nothing to scroll.
		const [height, view] = await alice.page.evaluate(() => [
			document.documentElement.scrollHeight,
			innerHeight
		]);
		expect(height).toBeLessThanOrEqual(view);
		expect(await violations(alice.page)).toEqual([]);
		expect(await violations(bob.page)).toEqual([]);
	} finally {
		await alice.context.close();
		await bob.context.close();
	}
});

// Every spelling of some bytes a search looks for.
function spellings(bytes: Uint8Array): string[] {
	const buffer = Buffer.from(bytes);
	return [
		buffer.toString('base64'),
		buffer.toString('base64').replace(/=+$/u, ''),
		toBase64Url(bytes),
		buffer.toString('hex'),
		buffer.toString('hex').toUpperCase()
	];
}

const BASE64_RUN = /[A-Za-z0-9+/_-]{20,}={0,2}/gu;
function decodedRuns(text: string): Buffer[] {
	const found: Buffer[] = [];
	for (const [run] of text.matchAll(BASE64_RUN)) {
		found.push(Buffer.from(run.replace(/-/gu, '+').replace(/_/gu, '/'), 'base64'));
	}
	return found;
}

// Where in what was seen any of the forbidden texts or byte strings appear.
function leaks(seen: Record[], texts: string[], bytes: Uint8Array[]): string[] {
	const found: string[] = [];
	for (const one of seen) {
		const lower = one.text.toLowerCase();
		if (texts.some((text) => text.length >= 8 && lower.includes(text.toLowerCase()))) {
			found.push(one.where);
			continue;
		}
		if (decodedRuns(one.text).some((run) => bytes.some((key) => run.includes(Buffer.from(key))))) {
			found.push(one.where);
		}
	}
	return found;
}

function serverLogs(): Record[] {
	return [
		{ where: 'the Node server', text: site.web.output },
		{ where: 'the voice service', text: site.voice.output }
	];
}

const roomIdOf = (page: Page) =>
	page.evaluate(() => {
		const code = location.pathname.split('/').pop();
		return sessionStorage.getItem(`hollerkey.room.${code}`);
	});

test('a #k= Room Secret never leaves the room page, and locks its voice', async ({ browser }) => {
	const seen: Record[] = [];
	const alice = await person(browser, seen);
	const bob = await person(browser, seen);
	try {
		const link = await newChannel(alice.page, site.url, true);
		const fragment = new URL(link).hash;
		expect(fragment).toMatch(/^#k=/);
		await bob.page.goto(link);
		await joinVoice(alice.page);
		await joinVoice(bob.page);
		await sameCode(alice.page, bob.page);
		await expect(alice.page.getByTitle('Locked with a Room Secret')).toBeVisible();
		await bob.page.getByTestId('safety-toggle').click();
		await expect(bob.page.getByTestId('psk-status')).toContainText('Room Secret from the link');

		const room = (await roomIdOf(alice.page))!;
		const secret = fromBase64Url(fragment.slice(3))!;
		expect(fragmentOf(secret)).toBe(fragment);
		const psk = await pskFromLink(room, secret);
		seen.push(...serverLogs());
		expect(seen.length).toBeGreaterThan(20);
		expect(
			leaks(
				seen,
				[fragment.slice(3), ...spellings(secret), ...spellings(psk.secret)],
				[secret, psk.secret]
			)
		).toEqual([]);
		// The search sees into the MLS messages: the PSK's id, sent in the clear, is found.
		expect(leaks(seen, [], [pskIdOf(room)]).length).toBeGreaterThan(0);
	} finally {
		await alice.context.close();
		await bob.context.close();
	}
});

test('a spoken passphrase never leaves the room page, and locks its voice', async ({ browser }) => {
	const seen: Record[] = [];
	const alice = await person(browser, seen);
	const bob = await person(browser, seen);
	const phrase = 'Velvet Harbor, quiet LANTERN orbit';
	try {
		const link = await newChannel(alice.page, site.url);
		await bob.page.goto(link);
		await joinVoice(alice.page, phrase);
		await joinVoice(bob.page, phrase);
		await sameCode(alice.page, bob.page);
		await expect(alice.page.getByTitle('Locked with a Room Secret')).toBeVisible();
		await alice.page.getByTestId('safety-toggle').click();
		await expect(alice.page.getByTestId('psk-status')).toContainText('Locked with a passphrase');

		const room = (await roomIdOf(alice.page))!;
		const psk = await pskFromPassphrase(room, phrase);
		const normalized = normalizePassphrase(phrase);
		const text = new TextEncoder();
		seen.push(...serverLogs());
		expect(
			leaks(
				seen,
				[
					phrase,
					normalized,
					encodeURIComponent(phrase),
					encodeURIComponent(normalized),
					...spellings(text.encode(phrase)),
					...spellings(text.encode(normalized)),
					...spellings(psk.secret)
				],
				[text.encode(phrase), text.encode(normalized), psk.secret]
			)
		).toEqual([]);
		expect(leaks(seen, [], [pskIdOf(room)]).length).toBeGreaterThan(0);
	} finally {
		await alice.context.close();
		await bob.context.close();
	}
});
