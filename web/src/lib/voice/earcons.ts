// Radio earcons (P2.3): the short sounds a walkie-talkie makes, synthesized
// on the device from a recipe of tones and never sent over the network or
// loaded as files (AGENTS.md, "Walkie-Talkie Floor Control & Earcons").
//
//   key     the microphone keys up: a click, then a short chirp
//   roger   the key comes up after a transmission: the Roger Beep, two rising
//           tones and a soft squelch tail
//   busy    the floor is someone else's, or was taken back: a double beep
//   join    someone came into the room: two rising notes
//   leave   someone left: the same two notes, falling
//   hand    someone raised their hand (P2.4): a bright two-note chime
//   knock   someone waits in the lobby (P2.4): two low knocks
//
// `render` turns a recipe into 48 kHz mono samples: pure arithmetic, the same
// in Node, every browser and (ported) Swift, with the noise of the click and
// the squelch from a fixed seed. `Earcons` plays them through Web Audio from
// buffers made once, so a cue sounds within a frame of being asked for.

export const CUES = ['key', 'roger', 'busy', 'join', 'leave', 'hand', 'knock'] as const;
export type Cue = (typeof CUES)[number];

// One tone of a recipe. Times are in seconds from the start of the cue. A tone
// rises over `attack` and fades over its last `release`; with `decay` it also
// dies away exponentially, by `decay` seconds per factor of e. `to` sweeps the
// frequency there linearly. `noise` is white noise in place of a waveform.
export type Tone = {
	at: number;
	length: number;
	frequency: number;
	to?: number;
	level: number;
	wave: 'sine' | 'triangle' | 'noise';
	decay?: number;
	attack?: number;
	release?: number;
};

export const SAMPLE_RATE = 48_000;
// No cue is louder than this, leaving room for the voices it plays over.
export const PEAK = 0.8;

export const RECIPES: Readonly<Record<Cue, readonly Tone[]>> = {
	key: [
		{
			at: 0,
			length: 0.006,
			frequency: 0,
			level: 0.55,
			wave: 'noise',
			attack: 0.0005,
			release: 0.003
		},
		{ at: 0.004, length: 0.045, frequency: 2400, to: 1600, level: 0.35, wave: 'sine', decay: 0.02 }
	],
	roger: [
		{ at: 0, length: 0.07, frequency: 1250, level: 0.45, wave: 'sine' },
		{ at: 0.075, length: 0.09, frequency: 1750, level: 0.45, wave: 'sine' },
		{ at: 0.17, length: 0.12, frequency: 0, level: 0.08, wave: 'noise', decay: 0.05 }
	],
	busy: [
		{ at: 0, length: 0.09, frequency: 480, level: 0.5, wave: 'triangle' },
		{ at: 0.16, length: 0.09, frequency: 480, level: 0.5, wave: 'triangle' }
	],
	join: [
		{ at: 0, length: 0.08, frequency: 660, level: 0.35, wave: 'sine' },
		{ at: 0.09, length: 0.12, frequency: 880, level: 0.35, wave: 'sine', decay: 0.08 }
	],
	leave: [
		{ at: 0, length: 0.08, frequency: 880, level: 0.35, wave: 'sine' },
		{ at: 0.09, length: 0.12, frequency: 660, level: 0.35, wave: 'sine', decay: 0.08 }
	],
	hand: [
		{ at: 0, length: 0.35, frequency: 1047, level: 0.3, wave: 'sine', decay: 0.12 },
		{ at: 0.08, length: 0.4, frequency: 1319, level: 0.3, wave: 'sine', decay: 0.14 }
	],
	knock: [
		{
			at: 0,
			length: 0.06,
			frequency: 190,
			to: 150,
			level: 0.7,
			wave: 'sine',
			decay: 0.018,
			attack: 0.001
		},
		{
			at: 0.14,
			length: 0.06,
			frequency: 190,
			to: 150,
			level: 0.7,
			wave: 'sine',
			decay: 0.018,
			attack: 0.001
		}
	]
};

const ATTACK = 0.002;
const RELEASE = 0.006;

// A small deterministic generator (mulberry32), so the noise in a cue is the
// same every time and everywhere.
function noise(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
	};
}

// How long a cue lasts, in seconds.
export function cueSeconds(cue: Cue): number {
	return Math.max(...RECIPES[cue].map((tone) => tone.at + tone.length));
}

// A cue as mono samples at `sampleRate`, every sample within ±PEAK, starting
// and ending at silence.
export function render(cue: Cue, sampleRate = SAMPLE_RATE): Float32Array<ArrayBuffer> {
	const out = new Float32Array(Math.ceil(cueSeconds(cue) * sampleRate) + 1);
	RECIPES[cue].forEach((tone, index) => addTone(out, tone, sampleRate, 0x484b + index));
	let peak = 0;
	for (const sample of out) peak = Math.max(peak, Math.abs(sample));
	if (peak > PEAK) for (let at = 0; at < out.length; at += 1) out[at] *= PEAK / peak;
	return out;
}

function addTone(out: Float32Array, tone: Tone, sampleRate: number, seed: number): void {
	const start = Math.round(tone.at * sampleRate);
	const count = Math.round(tone.length * sampleRate);
	const attack = (tone.attack ?? ATTACK) * sampleRate;
	const release = (tone.release ?? RELEASE) * sampleRate;
	const random = noise(seed);
	let phase = 0;
	for (let n = 0; n < count && start + n < out.length; n += 1) {
		const t = n / sampleRate;
		let envelope = tone.level;
		if (attack > 0 && n < attack) envelope *= n / attack;
		if (release > 0 && count - n < release) envelope *= (count - n) / release;
		if (tone.decay) envelope *= Math.exp(-t / tone.decay);
		let value: number;
		if (tone.wave === 'noise') {
			value = random();
		} else {
			const frequency =
				tone.to === undefined
					? tone.frequency
					: tone.frequency + ((tone.to - tone.frequency) * n) / count;
			phase += frequency / sampleRate;
			phase -= Math.floor(phase);
			value = tone.wave === 'sine' ? Math.sin(2 * Math.PI * phase) : 1 - 4 * Math.abs(phase - 0.5);
		}
		out[start + n] += envelope * value;
	}
}

// What the person chose for the cues: whether they sound, and how loud (0 to 1).
export type EarconSettings = { enabled: boolean; volume: number };

// Plays cues on a page. The AudioContext is the page's own (a room's playback
// one, so cues follow the chosen speakers); buffers are made the first time
// each cue plays and kept.
export class Earcons {
	readonly #context: BaseAudioContext;
	readonly #output: AudioNode;
	readonly #buffers = new Map<Cue, AudioBuffer>();
	settings: EarconSettings;

	constructor(
		context: BaseAudioContext,
		settings: EarconSettings = { enabled: true, volume: 0.6 },
		output: AudioNode = context.destination
	) {
		this.#context = context;
		this.#output = output;
		this.settings = { ...settings };
	}

	buffer(cue: Cue): AudioBuffer {
		let buffer = this.#buffers.get(cue);
		if (!buffer) {
			const samples = render(cue, this.#context.sampleRate);
			buffer = this.#context.createBuffer(1, samples.length, this.#context.sampleRate);
			buffer.copyToChannel(samples, 0);
			this.#buffers.set(cue, buffer);
		}
		return buffer;
	}

	// Sound a cue now (or `when`, in the context's time); nothing when cues are off.
	play(cue: Cue, when = 0): AudioBufferSourceNode | null {
		const volume = Math.min(1, Math.max(0, this.settings.volume));
		if (!this.settings.enabled || volume === 0) return null;
		const source = this.#context.createBufferSource();
		source.buffer = this.buffer(cue);
		const gain = this.#context.createGain();
		gain.gain.value = volume;
		source.connect(gain).connect(this.#output);
		source.addEventListener('ended', () => gain.disconnect(), { once: true });
		source.start(when);
		return source;
	}
}
