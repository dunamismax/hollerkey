// The Room Secret never leaves the page (P1.6, D-2): people join a locked
// room's voice through the site's pipeline, with the secret in their page's
// own `#k=` fragment (read as the site reads it, readFragment) or as a spoken
// passphrase, and hear each other under the PSK it makes. Everything the
// pages send and receive is kept, every HTTP request (address, headers, body)
// and every WebSocket frame, and so is what they print and what the voice
// service logs. None of it holds the secret, the passphrase, or the PSK made
// from them, in any spelling: text, base64, base64url or hex, nor as bytes
// inside a frame's base64 (the MLS messages). The PSK's id, which the group's
// commits carry in the clear, is found there, so the search can see into the
// MLS messages. The room page itself comes with Phase 3, which runs the same
// search through it (P3.2).
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
	fragmentOf,
	normalizePassphrase,
	pskFromLink,
	pskFromPassphrase,
	pskIdOf,
	toBase64Url
} from '../../src/lib/voice/psk.ts';
import { canTransform } from './browsers.ts';
import {
	everyoneHearsEveryone,
	joining,
	newRoom,
	open,
	outputOf,
	startVoice,
	stopVoice,
	type Person
} from './people.ts';
import type { JoinOptions } from './room.ts';
import { PSK_PORT } from './vite.config.ts';

test.beforeEach(({ browserName }) => {
	test.skip(!canTransform(browserName), 'this build of the engine has no RTCRtpScriptTransform');
});

// Something a page sent, received or printed, or the service logged: its text,
// and the bytes of every base64 run in it long enough to hold a key.
type Seen = { where: string; text: string; bytes: Uint8Array[] };

const BASE64_RUN = /[A-Za-z0-9+/_-]{20,}={0,2}/gu;
function bytesIn(text: string): Uint8Array[] {
	const found: Uint8Array[] = [];
	for (const [run] of text.matchAll(BASE64_RUN)) {
		const standard = run.replace(/-/gu, '+').replace(/_/gu, '/').replace(/=+$/u, '');
		try {
			found.push(new Uint8Array(Buffer.from(standard, 'base64')));
		} catch {
			// Not base64 after all.
		}
	}
	return found;
}

function seenOf(where: string, payload: string | Buffer): Seen {
	const text = typeof payload === 'string' ? payload : payload.toString('latin1');
	const bytes = bytesIn(text);
	if (typeof payload !== 'string') bytes.push(new Uint8Array(payload));
	return { where, text, bytes };
}

// Keep everything a page does on the network, and what it prints.
function watch(seen: Seen[]): (page: Page) => void {
	return (page) => {
		page.on('request', (request) =>
			seen.push(
				seenOf(
					`${request.method()} ${request.url()}`,
					[request.url(), JSON.stringify(request.headers()), request.postData() ?? ''].join('\n')
				)
			)
		);
		page.on('websocket', (socket) => {
			seen.push(seenOf(`websocket ${socket.url()}`, socket.url()));
			socket.on('framesent', ({ payload }) => seen.push(seenOf('frame sent', payload)));
			socket.on('framereceived', ({ payload }) => seen.push(seenOf('frame received', payload)));
		});
		page.on('console', (message) => seen.push(seenOf('console', message.text())));
	};
}

// What must not be found: words, and byte strings in every spelling.
type Needles = { name: string; words: string[]; bytes: Uint8Array[] };

const spellings = (bytes: Uint8Array): string[] => {
	const buffer = Buffer.from(bytes);
	return [
		toBase64Url(bytes),
		buffer.toString('base64').replace(/=+$/u, ''),
		buffer.toString('hex'),
		buffer.toString('hex').toUpperCase()
	];
};

const contains = (haystack: Uint8Array, needle: Uint8Array): boolean =>
	Buffer.from(haystack.buffer, haystack.byteOffset, haystack.byteLength).indexOf(needle) >= 0;

function found(seen: Seen[], needles: Needles): string[] {
	const words = [...needles.words, ...needles.bytes.flatMap(spellings)];
	const hits: string[] = [];
	for (const one of seen) {
		for (const word of words) {
			if (one.text.includes(word) || one.text.includes(encodeURIComponent(word))) {
				hits.push(`${needles.name} as "${word.slice(0, 12)}…" in ${one.where}`);
			}
		}
		for (const needle of needles.bytes) {
			if (one.bytes.some((bytes) => contains(bytes, needle))) {
				hits.push(`${needles.name} as bytes in ${one.where}`);
			}
		}
	}
	return hits;
}

// Two people in a locked room on a voice service whose log is kept; `given`
// says how each holds the secret, and `address` what their page is opened at.
async function lockedRoom(
	browser: Browser,
	room: string,
	address: string,
	given: Partial<JoinOptions>[]
): Promise<{ seen: Seen[]; log: string }> {
	const service = await startVoice(PSK_PORT);
	const seen: Seen[] = [];
	try {
		const people: Person[] = [];
		for (const [member, more] of given.entries()) {
			const page = await open(browser, address, watch(seen));
			const options = joining(browser.browserType().name(), room, member, [0, 1], {
				url: `ws://127.0.0.1:${PSK_PORT}/voice`,
				...more
			});
			await page.evaluate((one) => window.room.join(one), options);
			people.push({ page, member });
		}
		const reports = await everyoneHearsEveryone(people);
		expect(reports.map(({ epoch }) => epoch)).toEqual([1, 1]);
		for (const person of people) await person.page.context().close();
	} finally {
		await stopVoice(service);
	}
	return { seen, log: outputOf(service) };
}

// The PSK's id is in the group's commits, in the clear: the search sees it.
function expectTheIdFound(seen: Seen[], room: string): void {
	const id = pskIdOf(room);
	const frames = seen.filter(({ where }) => where.startsWith('frame'));
	expect(frames.length).toBeGreaterThan(10);
	expect(frames.some(({ bytes }) => bytes.some((one) => contains(one, id)))).toBe(true);
}

test('a link secret in the page’s #k= fragment reaches no request, socket, console or service log', async ({
	browser
}) => {
	const room = newRoom();
	const secret = new Uint8Array(16).map((_, at) => 0xa0 + at * 7);
	const psk = await pskFromLink(room, secret);
	const fragment = fragmentOf(secret);
	const { seen, log } = await lockedRoom(browser, room, `/room.html${fragment}`, [
		{ secret: 'fragment' },
		{ secret: 'fragment' }
	]);
	expect(seen.some(({ where }) => where.startsWith('GET ') && where.includes('/room.html'))).toBe(
		true
	);
	// The address each page was opened at carried the fragment; no request did.
	for (const one of seen.filter(({ where }) => /^[A-Z]+ /u.test(where))) {
		expect(one.text, one.where).not.toContain('#k=');
	}
	expectTheIdFound(seen, room);
	const everything = [...seen, seenOf('the voice service log', log)];
	expect(
		found(everything, { name: 'the link secret', words: [fragment], bytes: [secret] })
	).toEqual([]);
	expect(found(everything, { name: 'the PSK', words: [], bytes: [psk.secret] })).toEqual([]);
	// The service logs counts and codes: not the room either (AGENTS.md).
	expect(log).not.toContain(room);
});

test('a spoken passphrase, said two ways, makes one PSK and reaches no request, socket, console or service log', async ({
	browser
}) => {
	const room = newRoom();
	const said = 'Copper lantern, seven orbits over the quiet harbor';
	const heard = 'copper LANTERN seven orbits; over the quiet harbor!';
	expect(normalizePassphrase(heard)).toBe(normalizePassphrase(said));
	const psk = await pskFromPassphrase(room, said);
	const { seen, log } = await lockedRoom(browser, room, '/room.html', [
		{ passphrase: said },
		{ passphrase: heard }
	]);
	expectTheIdFound(seen, room);
	const words = [said, heard, normalizePassphrase(said)];
	const encoded = words.map((one) => new TextEncoder().encode(one));
	const everything = [...seen, seenOf('the voice service log', log)];
	expect(found(everything, { name: 'the passphrase', words, bytes: encoded })).toEqual([]);
	expect(found(everything, { name: 'the PSK', words: [], bytes: [psk.secret] })).toEqual([]);
	expect(log).not.toContain(room);
});
