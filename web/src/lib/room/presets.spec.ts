// Saved Channel Presets (P2.5b): CH 1 to CH 8 in this browser alone.
import { describe, expect, it } from 'vitest';
import {
	forgetPreset,
	isRoomLink,
	PRESETS_KEY,
	readDial,
	relinkPreset,
	renamePreset,
	savePreset,
	type PresetStorage
} from './presets.ts';

function storage(initial: string | null = null): PresetStorage & { value: string | null } {
	const kept = {
		value: initial,
		getItem: () => kept.value,
		setItem: (_key: string, value: string) => {
			kept.value = value;
		}
	};
	return kept;
}

const link = (n: number) => `/r/pQ7xT2mN9aBcDeF${n}#k=3q2-7wEAAAD_____AAAAAA`;

describe('saved channel presets', () => {
	it('start empty, and fill the first free position', () => {
		const kept = storage();
		expect(readDial(kept)).toEqual(Array(8).fill(null));
		expect(savePreset(kept, { link: link(0), label: 'Family', mode: 'walkie_talkie' })).toBe(0);
		expect(savePreset(kept, { link: link(1), label: 'Crew', mode: 'call' })).toBe(1);
		forgetPreset(kept, 0);
		expect(savePreset(kept, { link: link(2), label: 'Night shift', mode: 'meeting' })).toBe(0);
		expect(readDial(kept).slice(0, 3)).toEqual([
			{ link: link(2), label: 'Night shift', mode: 'meeting' },
			{ link: link(1), label: 'Crew', mode: 'call' },
			null
		]);
	});

	it('keep one position per link, with its fragment, and refuse when full', () => {
		const kept = storage();
		for (let n = 0; n < 8; n += 1) {
			expect(savePreset(kept, { link: link(n), label: `CH ${n}`, mode: 'call' })).toBe(n);
		}
		expect(savePreset(kept, { link: link(3), label: '  Renamed \n here ', mode: 'call' })).toBe(3);
		expect(readDial(kept)[3]?.label).toBe('Renamed here');
		expect(readDial(kept)[3]?.link).toContain('#k=');
		expect(savePreset(kept, { link: '/r/K7QM-4TZX', label: 'Full', mode: 'call' })).toBeNull();
		expect(() =>
			savePreset(kept, { link: 'https://example.com/r/x', label: 'x', mode: 'call' })
		).toThrow();
	});

	it('follow a room to the new link its host made, keeping the fragment', () => {
		const kept = storage();
		savePreset(kept, { link: link(0), label: 'Family', mode: 'walkie_talkie' });
		savePreset(kept, { link: link(1), label: 'Crew', mode: 'call' });
		expect(relinkPreset(kept, '/r/pQ7xT2mN9aBcDeF1', '/r/Zt5nR8wq2LxYb7cA')).toBe(1);
		expect(readDial(kept)[1]).toEqual({
			link: '/r/Zt5nR8wq2LxYb7cA#k=3q2-7wEAAAD_____AAAAAA',
			label: 'Crew',
			mode: 'call'
		});
		expect(readDial(kept)[0]?.link).toBe(link(0));
		expect(relinkPreset(kept, '/r/K7QM-4TZX', '/r/Zt5nR8wq2LxYb7cB')).toBeNull();
		expect(() => relinkPreset(kept, link(0), 'https://example.com/r/x')).toThrow();
	});

	it('read nothing they cannot trust from storage', () => {
		for (const bad of [
			'not json',
			'{}',
			'[1, "two"]',
			JSON.stringify([{ link: 'javascript:alert(1)', label: 'x', mode: 'call' }])
		]) {
			expect(readDial(storage(bad))).toEqual(Array(8).fill(null));
		}
		expect(readDial(null)).toEqual(Array(8).fill(null));
		const kept = storage(
			JSON.stringify([
				{ link: link(0), label: 'A'.repeat(80), mode: 'radio' },
				{ link: link(1), label: 'B'.repeat(80), mode: 'call' }
			])
		);
		expect(readDial(kept)[0]).toBeNull();
		expect(readDial(kept)[1]?.label).toHaveLength(32);
		expect(kept.value).not.toBeNull();
		expect(PRESETS_KEY).toBe('hollerkey.presets.v1');
	});

	it('renames a saved preset locally without touching its link or mode', () => {
		const kept = storage();
		savePreset(kept, { link: link(0), label: 'Channel Oak 12', mode: 'walkie_talkie' });
		expect(renamePreset(kept, 0, '  Trail   Crew  ')).toEqual({
			link: link(0),
			label: 'Trail Crew',
			mode: 'walkie_talkie'
		});
		expect(readDial(kept)[0]?.label).toBe('Trail Crew');
		expect(renamePreset(kept, 0, '   ')?.label).toBe('Channel');
		expect(renamePreset(kept, 4, 'Empty')).toBeNull();
		expect(renamePreset(kept, -1, 'Bad')).toBeNull();
		expect(renamePreset(kept, 8, 'Bad')).toBeNull();
	});

	it('take only a room’s link on this site', () => {
		expect(isRoomLink('/r/pQ7xT2mN9aBcDeF0')).toBe(true);
		expect(isRoomLink('/r/K7QM-4TZX')).toBe(true);
		expect(isRoomLink('/r/pQ7xT2mN9aBcDeF0#k=abc')).toBe(true);
		for (const bad of [
			'//evil.example/r/pQ7xT2mN9aBcDeF0',
			'/r/short',
			'/r/pQ7xT2mN9aBcDeF0?x=1',
			'https://hollerkey.com/r/pQ7xT2mN9aBcDeF0',
			'/r/pQ7xT2mN9aBcDeF0#k=<script>'
		]) {
			expect(isRoomLink(bad)).toBe(false);
		}
	});
});
