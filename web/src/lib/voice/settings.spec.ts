// What a browser keeps of a person's voice choices (P1.5), and the Opus presets.
import { describe, expect, it } from 'vitest';
import {
	DEFAULTS,
	MAX_PEOPLE,
	STORAGE_KEY,
	bitrateOf,
	clampSensitivity,
	clampVolume,
	loadSettings,
	parseSettings,
	saveSettings,
	serializeSettings,
	withEntry
} from './settings.ts';

class Memory implements Storage {
	#items = new Map<string, string>();
	refuse = false;
	get length() {
		return this.#items.size;
	}
	clear() {
		this.#items.clear();
	}
	getItem(key: string) {
		if (this.refuse) throw new DOMException('denied', 'SecurityError');
		return this.#items.get(key) ?? null;
	}
	key(index: number) {
		return [...this.#items.keys()][index] ?? null;
	}
	removeItem(key: string) {
		this.#items.delete(key);
	}
	setItem(key: string, value: string) {
		if (this.refuse) throw new DOMException('full', 'QuotaExceededError');
		this.#items.set(key, value);
	}
}

describe('voice settings', () => {
	it('start at the defaults', () => {
		expect(parseSettings(null)).toEqual(DEFAULTS);
		expect(DEFAULTS).toMatchObject({
			listenOnly: false,
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true,
			denoise: true,
			gate: false,
			sensitivity: 0.5,
			preset: 'standard',
			spatial: true
		});
	});

	it('are kept under HollerKey’s own key', () => {
		const storage = new Memory();
		saveSettings(storage, { ...DEFAULTS, listenOnly: true, preset: 'studio', gate: true });
		expect(STORAGE_KEY).toBe('hollerkey.voice');
		expect(loadSettings(storage)).toEqual({
			...DEFAULTS,
			listenOnly: true,
			preset: 'studio',
			gate: true
		});
	});

	it('keep what is well formed and drop the rest', () => {
		const stored = JSON.stringify({
			listenOnly: 'yes',
			gate: true,
			sensitivity: 7,
			input: 'mic-1',
			output: 7,
			preset: 'loud',
			spatial: false,
			volumes: { alice: 1.5, bob: 9, carol: -1, dave: 'loud', [''.padEnd(65, 'x')]: 1 },
			mutes: { alice: true, bob: 'no' }
		});
		expect(parseSettings(stored)).toEqual({
			...DEFAULTS,
			gate: true,
			sensitivity: 1,
			input: 'mic-1',
			spatial: false,
			volumes: { alice: 1.5, bob: 2, carol: 0 },
			mutes: { alice: true }
		});
		expect(parseSettings('not json')).toEqual(DEFAULTS);
		expect(parseSettings('[1,2]')).toEqual(DEFAULTS);
	});

	it('clamp volumes to 0 to 200%, and the gate’s sensitivity to 0 to 1', () => {
		expect([clampVolume(-1), clampVolume(0.333), clampVolume(3), clampVolume(NaN)]).toEqual([
			0, 0.33, 2, 1
		]);
		expect([clampSensitivity(-1), clampSensitivity(0.256), clampSensitivity(NaN)]).toEqual([
			0, 0.26, 0.5
		]);
	});

	it('keep the newest people when there are too many', () => {
		let mutes: Record<string, boolean> = {};
		for (let at = 0; at < MAX_PEOPLE + 10; at += 1) mutes = withEntry(mutes, `p${at}`, true);
		mutes = withEntry(mutes, 'p0', false);
		const kept = parseSettings(serializeSettings({ ...DEFAULTS, mutes })).mutes;
		expect(Object.keys(kept)).toHaveLength(MAX_PEOPLE);
		expect(kept.p0).toBe(false);
		expect(kept.p5).toBeUndefined();
		expect(kept[`p${MAX_PEOPLE + 9}`]).toBe(true);
	});

	it('work without storage, or with storage that refuses', () => {
		const storage = new Memory();
		storage.refuse = true;
		expect(() => saveSettings(storage, DEFAULTS)).not.toThrow();
		expect(loadSettings(storage)).toEqual(DEFAULTS);
		expect(loadSettings(null)).toEqual(DEFAULTS);
	});
});

describe('the Opus presets (D-4)', () => {
	it('ask for 24, 48 or 64, and 96 kbps', () => {
		expect(bitrateOf('low')).toBe(24_000);
		expect(bitrateOf('standard')).toBe(64_000);
		expect(bitrateOf('standard', 'walkie')).toBe(48_000);
		expect(bitrateOf('studio', 'walkie')).toBe(96_000);
	});
});

describe('earcon choices (P2.3)', () => {
	it('sounds radio earcons at 60% by default, and keeps a choice within 0 to 1', () => {
		expect(DEFAULTS).toMatchObject({ earcons: true, earconVolume: 0.6 });
		expect(parseSettings(JSON.stringify({ earcons: false, earconVolume: 0.25 }))).toMatchObject({
			earcons: false,
			earconVolume: 0.25
		});
		expect(parseSettings(JSON.stringify({ earcons: 'no', earconVolume: 7 }))).toMatchObject({
			earcons: true,
			earconVolume: 1
		});
	});

	it('keeps how the talk key works, hold by default', () => {
		expect(parseSettings(null).talkKey).toBe('hold');
		expect(parseSettings(JSON.stringify({ talkKey: 'toggle' })).talkKey).toBe('toggle');
		expect(parseSettings(JSON.stringify({ talkKey: 'latch' })).talkKey).toBe('hold');
	});
});
