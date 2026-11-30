// Radio earcons (P2.3): every cue rendered from its recipe, checked for
// length, loudness, clean edges and the tones it should carry.
import { describe, expect, it } from 'vitest';
import { CUES, PEAK, RECIPES, SAMPLE_RATE, cueSeconds, render, type Cue } from './earcons.ts';

/** The power of one frequency over a stretch of samples (Goertzel), as a share of the stretch's whole power. */
function share(samples: Float32Array, from: number, to: number, frequency: number): number {
	const start = Math.round(from * SAMPLE_RATE);
	const end = Math.round(to * SAMPLE_RATE);
	const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / SAMPLE_RATE);
	let [s1, s2, energy] = [0, 0, 0];
	for (let n = start; n < end; n += 1) {
		const s0 = samples[n] + coefficient * s1 - s2;
		s2 = s1;
		s1 = s0;
		energy += samples[n] * samples[n];
	}
	const power = s1 * s1 + s2 * s2 - coefficient * s1 * s2;
	return power / ((energy * (end - start)) / 2);
}

const peak = (samples: Float32Array) => samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0);

describe('radio earcons', () => {
	it.each(CUES)(
		'renders %s short, within its peak, from silence to silence, the same each time',
		(cue) => {
			const samples = render(cue);
			const seconds = cueSeconds(cue);
			expect(seconds).toBeGreaterThan(0.04);
			expect(seconds).toBeLessThan(0.5);
			expect(samples.length).toBe(Math.ceil(seconds * SAMPLE_RATE) + 1);
			expect(peak(samples)).toBeGreaterThan(0.1);
			expect(peak(samples)).toBeLessThanOrEqual(PEAK + 1e-6);
			expect(Math.abs(samples[0])).toBeLessThan(1e-3);
			expect(Math.abs(samples[samples.length - 1])).toBeLessThan(1e-3);
			expect(render(cue)).toEqual(samples);
		}
	);

	it.each([
		['roger', 0.01, 0.06, 1250],
		['roger', 0.085, 0.155, 1750],
		['busy', 0.01, 0.08, 480],
		['busy', 0.17, 0.24, 480],
		['join', 0.01, 0.07, 660],
		['join', 0.1, 0.15, 880],
		['leave', 0.01, 0.07, 880],
		['leave', 0.1, 0.15, 660],
		['hand', 0.01, 0.07, 1047]
	] as [Cue, number, number, number][])(
		'%s carries its tone between %ss and %ss at %d Hz',
		(cue, from, to, frequency) => {
			const samples = render(cue);
			expect(share(samples, from, to, frequency)).toBeGreaterThan(0.8);
			expect(share(samples, from, to, frequency * 1.3)).toBeLessThan(0.05);
		}
	);

	it('keeps the busy tone’s gap silent, so the two beeps are heard apart', () => {
		const samples = render('busy');
		const gap = samples.subarray(Math.round(0.095 * SAMPLE_RATE), Math.round(0.155 * SAMPLE_RATE));
		expect(peak(gap)).toBe(0);
	});

	it('renders at another sample rate for a context that runs at one', () => {
		const samples = render('roger', 44_100);
		expect(samples.length).toBe(Math.ceil(cueSeconds('roger') * 44_100) + 1);
		expect(peak(samples)).toBeLessThanOrEqual(PEAK + 1e-6);
		expect(Object.keys(RECIPES).sort()).toEqual([...CUES].sort());
	});
});
