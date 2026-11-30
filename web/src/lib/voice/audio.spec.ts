// The parts of the browser audio pipeline that need no browser (P1.5): the
// noise gate's processor, run here under Node as an AudioWorklet would run it,
// the speaking ring, spatial places, the loopback's SDP, the microphone's
// constraints and refusals, and what a room tells a person when it ends.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GATE_HOLD_MS, GATE_RELEASE_MS, thresholdOf } from './gate.ts';
import { constraintsFor, explainMic, problemOf } from './microphone.ts';
import { SpeakingGate, forLoopback, panAt, rms } from './playback.ts';
import { explainClose } from './room.ts';
import { DEFAULTS } from './settings.ts';
import { CLOSE } from './signalling.ts';

const RATE = 48000;
const BLOCK = 128;

type Processor = {
	port: {
		postMessage(message: unknown): void;
		onmessage: ((event: { data: unknown }) => void) | null;
	};
	process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
};

// gate.worklet.js, loaded as the browser's AudioWorkletGlobalScope would.
function gate(threshold: number): { processor: Processor; posted: unknown[] } {
	const posted: unknown[] = [];
	let made: (new (options: unknown) => Processor) | null = null;
	class AudioWorkletProcessor {
		port = {
			postMessage: (message: unknown) => posted.push(message),
			onmessage: null as ((event: { data: unknown }) => void) | null
		};
	}
	const code = readFileSync(path.join(import.meta.dirname, 'gate.worklet.js'), 'utf8');
	new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', code)(
		AudioWorkletProcessor,
		(name: string, processor: new (options: unknown) => Processor) => {
			expect(name).toBe('hollerkey-gate');
			made = processor;
		},
		RATE
	);
	const processor = new made!({
		processorOptions: { threshold, holdMs: GATE_HOLD_MS, attackMs: 3, releaseMs: GATE_RELEASE_MS }
	});
	return { processor, posted };
}

// Blocks of a sine at `level` (its root mean square), through the gate: the
// root mean square of what came out of each.
function run(processor: Processor, level: number, blocks: number): number[] {
	const out: number[] = [];
	for (let block = 0; block < blocks; block += 1) {
		const input = new Float32Array(BLOCK);
		for (let at = 0; at < BLOCK; at += 1) {
			input[at] = level * Math.SQRT2 * Math.sin((2 * Math.PI * 733 * (block * BLOCK + at)) / RATE);
		}
		const output = new Float32Array(BLOCK);
		expect(processor.process([[input]], [[output]])).toBe(true);
		out.push(rms(output));
	}
	return out;
}

const blocksIn = (ms: number) => Math.ceil(((ms / 1000) * RATE) / BLOCK);

describe('the noise gate (VAD)', () => {
	it('maps sensitivity to a threshold from -30 to -70 dBFS', () => {
		const db = (value: number) => Math.round(20 * Math.log10(value));
		expect([db(thresholdOf(0)), db(thresholdOf(0.5)), db(thresholdOf(1))]).toEqual([-30, -50, -70]);
		expect(thresholdOf(7)).toBe(thresholdOf(1));
		expect(thresholdOf(NaN)).toBe(thresholdOf(0.5));
	});

	it('passes silence under the threshold, and a voice over it within a block', () => {
		const { processor, posted } = gate(thresholdOf(0.5));
		// A quiet room at -60 dBFS stays out.
		expect(Math.max(...run(processor, 0.001, 50))).toBe(0);
		expect(posted).toEqual([]);
		// A voice at -20 dBFS opens it at once: the first block is mostly through.
		const voice = run(processor, 0.1, 20);
		expect(voice[0]).toBeGreaterThan(0.05);
		expect(voice.slice(1).every((one) => Math.abs(one - 0.1) < 0.002)).toBe(true);
		expect(posted).toEqual([{ open: true }]);
	});

	it('holds open between words, then fades out and closes', () => {
		const { processor, posted } = gate(thresholdOf(0.5));
		run(processor, 0.1, 10);
		// A pause shorter than the hold: still open, the room's sound let through.
		const pause = run(processor, 0.0001, blocksIn(GATE_HOLD_MS) - 2);
		expect(pause.every((one) => Math.abs(one - 0.0001) < 0.00001)).toBe(true);
		expect(posted).toEqual([{ open: true }]);
		// Then it closes, fading out over the release.
		const after = run(processor, 0.0001, blocksIn(GATE_RELEASE_MS) + 4);
		expect(posted).toEqual([{ open: true }, { open: false }]);
		expect(after.at(-1)).toBe(0);
		// Speech that falls between half the threshold and the threshold keeps it
		// open, though no longer than half the hold after it.
		run(processor, 0.1, 5);
		const soft = run(processor, thresholdOf(0.5) * 0.7, blocksIn(GATE_HOLD_MS) * 3);
		expect(soft.every((one) => one > 0)).toBe(true);
		expect(posted.at(-1)).toEqual({ open: true });
	});

	it('takes a new threshold from the page', () => {
		const { processor } = gate(thresholdOf(0.5));
		expect(Math.max(...run(processor, 0.001, 5))).toBe(0);
		processor.port.onmessage!({ data: { threshold: thresholdOf(1) } });
		expect(run(processor, 0.001, 5).at(-1)).toBeGreaterThan(0.0009);
		// Anything but a positive number is ignored.
		processor.port.onmessage!({ data: { threshold: -1 } });
		processor.port.onmessage!({ data: 'loud' });
		expect(run(processor, 0.001, 5).at(-1)).toBeGreaterThan(0.0009);
	});
});

describe('the speaking ring', () => {
	it('lights as soon as a voice passes the threshold and holds between words', () => {
		const ring = new SpeakingGate(0.02, 400);
		expect(ring.update(0.001, 0)).toBe(false);
		expect(ring.update(0.05, 100)).toBe(true);
		expect(ring.update(0.001, 300)).toBe(true);
		expect(ring.update(0.001, 499)).toBe(true);
		expect(ring.update(0.001, 500)).toBe(false);
	});

	it('measures a block of samples', () => {
		expect(rms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
		expect(rms(new Float32Array(0))).toBe(0);
	});
});

describe('spatial audio', () => {
	it('spreads voices evenly from left to right, never all the way into one ear', () => {
		expect(panAt(0, 1)).toBe(0);
		expect([panAt(0, 2), panAt(1, 2)]).toEqual([-0.7, 0.7]);
		expect([0, 1, 2, 3, 4].map((at) => panAt(at, 5))).toEqual([-0.7, -0.35, 0, 0.35, 0.7]);
		expect(panAt(9, 3)).toBe(0.7);
		expect(panAt(-2, 3)).toBe(-0.7);
		expect(panAt(NaN, 3)).toBe(0);
	});

	it('asks the loopback for stereo Opus in 10 ms frames', () => {
		const sdp = [
			'v=0',
			'm=audio 9 UDP/TLS/RTP/SAVPF 111 63',
			'a=rtpmap:111 opus/48000/2',
			'a=fmtp:111 minptime=10;useinbandfec=1;stereo=0',
			'a=rtpmap:63 red/48000/2',
			'a=ptime:20',
			''
		].join('\r\n');
		const out = forLoopback(sdp);
		expect(out).toContain(
			'a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=256000\r\na=ptime:10\r\n'
		);
		expect(out).not.toContain('a=ptime:20');
		expect(out.match(/a=ptime:/g)).toHaveLength(1);
		expect(forLoopback('v=0\r\n')).toBe('v=0\r\n');
	});
});

describe('the microphone', () => {
	it('asks for the chosen device and processing, in mono', () => {
		expect(constraintsFor(DEFAULTS)).toEqual({
			channelCount: { ideal: 1 },
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true
		});
		expect(constraintsFor({ ...DEFAULTS, input: 'usb', echoCancellation: false })).toMatchObject({
			deviceId: { ideal: 'usb' },
			echoCancellation: false
		});
	});

	it('explains each refusal in plain words, leaving the person listening', () => {
		const named = (name: string) => Object.assign(new Error(name), { name });
		expect(problemOf(named('NotAllowedError'))).toBe('denied');
		expect(problemOf(named('NotFoundError'))).toBe('no-device');
		expect(problemOf(named('NotReadableError'))).toBe('busy');
		expect(problemOf(named('SecurityError'))).toBe('insecure');
		expect(problemOf(named('NotSupportedError'))).toBe('unsupported');
		expect(problemOf(null)).toBe('failed');
		expect(explainMic('denied')).toMatch(/allow the microphone/);
		for (const problem of ['denied', 'no-device', 'busy', 'failed'] as const) {
			expect(explainMic(problem)).toMatch(/listen/);
		}
	});
});

describe('a room that ends', () => {
	it('tells the person why, the Room Secret first among them', () => {
		expect(explainClose(1000)).toBeNull();
		expect(explainClose(CLOSE.mismatch)).toMatch(/Room Secret .* does not match/);
		expect(explainClose(CLOSE.unreachable)).toMatch(/network/);
		for (const code of [CLOSE.full, CLOSE.removedFromRoom, CLOSE.replaced, 1006, 4400]) {
			expect(explainClose(code)).toBeTruthy();
		}
	});
});
