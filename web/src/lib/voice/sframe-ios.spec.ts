// The iPhone and iPad app's SFrame fixture (P5.2): frames sealed by this
// page's `KeyStore` (sframe.ts), and a script of what a listening `KeyStore`
// makes of a run of frames, for HollerKeyKit's `SFrameKeyStore` to match byte
// for byte and outcome for outcome (SFrameInteropTests.swift). A frame the
// page seals the app opens, and the other way round, because both seal the
// same bytes from the same key, key id and counter.
//
// This test fails while the committed fixture is stale. `pnpm ios:fixtures`
// writes it again. A change to either side lands in both in the same commit.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { KeyStore, LAYOUT, REPLAY_WINDOW, importBaseKey, kidOf, type Bytes } from './sframe.ts';
import { hex } from './sframe-vectors.ts';

const FIXTURE = new URL('../../../../ios/HollerKeyKit/Fixtures/sframe.json', import.meta.url);

// A base key no one holds: the first 16 bytes of a hash of the epoch's name.
function baseKeyBytes(epoch: bigint): Bytes {
	const digest = createHash('sha256').update(`hollerkey sframe fixture epoch ${epoch}`).digest();
	return new Uint8Array(digest.subarray(0, 16));
}

// The n-th frame a speaker sends: lengths from empty to a 64 kbps Opus frame,
// with bytes that differ frame to frame.
function plaintext(n: number): Bytes {
	const length = [0, 1, 3, 20, 161, 320][n % 6];
	return Uint8Array.from({ length }, (_, at) => (n * 31 + at * 7) & 0xff);
}

type Sent = { epoch: string; sender: number; frames: { ctr: number; pt: string; ct: string }[] };

// Every frame a speaker seals under one epoch, from counter 0, keeping those
// whose counter is listed: the header's counter takes one byte, then two.
async function sent(sender: number, epoch: bigint, count: number, keep: number[]): Promise<Sent> {
	const store = new KeyStore();
	store.add(epoch, await importBaseKey(baseKeyBytes(epoch)));
	store.sendAs(sender, epoch);
	const frames: Sent['frames'] = [];
	for (let n = 0; n < count; n++) {
		const sealed = await store.seal(plaintext(n));
		if (keep.includes(n)) frames.push({ ctr: n, pt: hex(plaintext(n)), ct: hex(sealed!) });
	}
	return { epoch: String(epoch), sender, frames };
}

type Step =
	| { op: 'add'; epoch: string }
	| { op: 'sendAs'; sender: number; epoch: string }
	| { op: 'retire'; epoch: string }
	| { op: 'hold'; held: boolean }
	| { op: 'seal'; pt: string; ct: string | null }
	| {
			op: 'open';
			frame: string;
			from: number | null;
			result: { pt: string; sender: number; epoch: string } | { refusal: string };
	  };

// A listener at leaf 9 through joins, a replay, a frame from too far back,
// tampering, frames routed into the wrong stream, an epoch it has not been
// given, an epoch retired, an epoch whose slot a newer one took, and its own
// key id coming back to it. Each step's outcome is the TypeScript's.
async function script(): Promise<Step[]> {
	const steps: Step[] = [];
	const listener = new KeyStore();
	const speakers = new Map<string, KeyStore>();
	async function add(epoch: bigint) {
		listener.add(epoch, await importBaseKey(baseKeyBytes(epoch)));
		steps.push({ op: 'add', epoch: String(epoch) });
	}
	async function speaker(sender: number, epoch: bigint): Promise<KeyStore> {
		const name = `${sender}@${epoch}`;
		let store = speakers.get(name);
		if (!store) {
			store = new KeyStore();
			store.add(epoch, await importBaseKey(baseKeyBytes(epoch)));
			store.sendAs(sender, epoch);
			speakers.set(name, store);
		}
		return store;
	}
	async function frameFrom(sender: number, epoch: bigint, n: number): Promise<Bytes> {
		return (await (await speaker(sender, epoch)).seal(plaintext(n)))!;
	}
	async function open(frame: Uint8Array, from: number | null = null) {
		const opened = await listener.open(frame, from ?? undefined);
		steps.push({
			op: 'open',
			frame: hex(frame),
			from,
			result: opened.ok
				? {
						pt: hex(new Uint8Array(opened.data)),
						sender: opened.sender,
						epoch: String(opened.epoch)
					}
				: { refusal: opened.refusal }
		});
	}
	const hexOrNull = (bytes: Uint8Array | null) => (bytes ? hex(bytes) : null);
	const flip = (frame: Uint8Array, at: number) => {
		const out = new Uint8Array(frame);
		out[at] ^= 1;
		return out;
	};

	await add(5n);
	const a = [];
	for (let n = 0; n < REPLAY_WINDOW + 4; n++) a.push(await frameFrom(3, 5n, n));
	await open(a[0], 3);
	await open(a[2], 3);
	await open(a[1], 3);
	await open(a[1], 3); // replayed
	await open(a[0], 3); // replayed
	await open(a[REPLAY_WINDOW + 1], 3); // moves the window
	await open(a[2], 3); // already seen
	await open(a[1], 3); // 128 behind: too far back to tell, refused as a replay
	await open(a[3], 3); // 126 behind and never seen: opens
	await open(a[REPLAY_WINDOW + 3], 3);
	await open(a[REPLAY_WINDOW + 2], 3); // late but in the window
	await open(a[4], null); // a stream the page has not named: opens
	await open(a[5], 7); // routed into leaf 7's stream
	const b = await frameFrom(200, 5n, 0);
	await open(b, 200); // a two-byte key id
	await open(flip(b, b.length - 1), 200); // tag
	await open(flip(b, 4), 200); // frame
	await open(flip(a[6], 0), 3); // config byte: another key id or a broken header
	await open(new Uint8Array([0x00]), 3); // too short to hold a tag
	await open(new Uint8Array(0), 3); // empty
	await open(Uint8Array.of(0x98, 0x00, 0x01, ...new Uint8Array(20)), 3); // kid written with a leading zero
	const c = await frameFrom(3, 6n, 0);
	await open(c, 3); // unknown epoch
	await add(6n);
	await open(c, 3);
	listener.sendAs(9, 6n);
	steps.push({ op: 'sendAs', sender: 9, epoch: '6' });
	for (let n = 0; n < 3; n++) {
		const sealed = await listener.seal(plaintext(n));
		steps.push({ op: 'seal', pt: hex(plaintext(n)), ct: hexOrNull(sealed) });
	}
	const own = (await listener.seal(plaintext(3)))!;
	steps.push({ op: 'seal', pt: hex(plaintext(3)), ct: hex(own) });
	await open(own, null); // its own key id
	listener.hold(true);
	steps.push({ op: 'hold', held: true });
	steps.push({
		op: 'seal',
		pt: hex(plaintext(4)),
		ct: hexOrNull(await listener.seal(plaintext(4)))
	});
	listener.hold(false);
	steps.push({ op: 'hold', held: false });
	const resumed = (await listener.seal(plaintext(5)))!;
	steps.push({ op: 'seal', pt: hex(plaintext(5)), ct: hex(resumed) });
	// A second page sending as leaf 3 in epoch 5 starts again at counter 0,
	// which the listener has seen: why a counter must never restart.
	const again = new KeyStore();
	again.add(5n, await importBaseKey(baseKeyBytes(5n)));
	again.sendAs(3, 5n);
	await open((await again.seal(plaintext(0)))!, 3);
	listener.retire(5n);
	steps.push({ op: 'retire', epoch: '5' });
	await open(a[REPLAY_WINDOW], 3); // stale
	await add(21n); // takes slot 5, which held a retired epoch
	await open(a[7], 3); // an epoch-5 key id now names epoch 21: tampered
	await open(await frameFrom(3, 21n, 0), 3);
	await add(22n); // takes slot 6, the one this page sent under
	steps.push({
		op: 'seal',
		pt: hex(plaintext(6)),
		ct: hexOrNull(await listener.seal(plaintext(6)))
	});
	await open(c, 3); // slot 6 now holds 22: tampered
	await open(await frameFrom(4, 22n, 0), 4);
	await open(await frameFrom(255, 22n, 0), 255); // the highest leaf
	return steps;
}

export async function sframeFixture() {
	return {
		note: 'Written by pnpm ios:fixtures (web/src/lib/voice/sframe-ios.spec.ts). Never edit by hand.',
		layout: LAYOUT,
		replayWindow: REPLAY_WINDOW,
		baseKeys: Object.fromEntries(
			[5n, 6n, 21n, 22n].map((epoch) => [String(epoch), hex(baseKeyBytes(epoch))])
		),
		kids: [
			[0, 0n],
			[3, 5n],
			[3, 21n],
			[200, 6n],
			[255, 15n],
			[255, 16n]
		].map(([sender, epoch]) => ({
			sender,
			epoch: String(epoch),
			kid: kidOf(LAYOUT, Number(sender), BigInt(epoch)).toString(16)
		})),
		sent: [
			await sent(3, 5n, 300, [0, 1, 2, 7, 8, 255, 256, 299]),
			await sent(200, 6n, 10, [0, 9]),
			await sent(255, 22n, 2, [0, 1])
		],
		script: await script()
	};
}

it('sframe.json is what sframe.ts seals and opens', async () => {
	const text = JSON.stringify(await sframeFixture(), null, '\t') + '\n';
	if (process.env.IOS_FIXTURES === 'write') writeFileSync(FIXTURE, text);
	expect(
		readFileSync(FIXTURE, 'utf8') === text,
		'sframe.json is stale: run pnpm ios:fixtures'
	).toBe(true);
});
