// The iPhone and iPad app's earcons (P4.3a): each cue as this page's `render`
// makes it, its length, its loudest sample and every 61st sample, for
// HollerKeyKit's `Earcons.render` to match (EarconsTests.swift), so a cue
// sounds the same from a browser and the app.
//
// This test fails while the committed fixture is stale. `pnpm ios:fixtures`
// writes it again. A change to either side lands in both in the same commit.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CUES, PEAK, SAMPLE_RATE, render } from './earcons.ts';

const FIXTURE = new URL('../../../../ios/HollerKeyKit/Fixtures/earcons.json', import.meta.url);
const STRIDE = 61;

it('matches the app’s earcons fixture', () => {
	const cues = CUES.map((cue) => {
		const samples = render(cue);
		let peak = 0;
		for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
		return {
			cue,
			count: samples.length,
			peak,
			every: Array.from(samples.filter((_, at) => at % STRIDE === 0))
		};
	});
	const text = JSON.stringify({ sampleRate: SAMPLE_RATE, peak: PEAK, stride: STRIDE, cues }) + '\n';
	if (process.env.IOS_FIXTURES === 'write') writeFileSync(FIXTURE, text);
	expect(
		readFileSync(FIXTURE, 'utf8') === text,
		'earcons.json is stale: run pnpm ios:fixtures'
	).toBe(true);
});
