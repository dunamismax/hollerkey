import { describe, expect, it } from 'vitest';
import {
	CALLSIGN_MAX,
	CALLSIGN_MIN,
	cleanCallsign,
	NATURE,
	RADIO,
	randomCallsign
} from './callsigns.ts';

describe('random callsigns', () => {
	it('are a radio word, an outdoor word and two digits', () => {
		const seen = new Set<string>();
		for (let i = 0; i < 500; i++) {
			const callsign = randomCallsign();
			seen.add(callsign);
			const [radio, nature, number, ...rest] = callsign.split(' ');
			expect(rest).toEqual([]);
			expect(RADIO).toContain(radio);
			expect(NATURE).toContain(nature);
			expect(radio).not.toBe(nature);
			expect(number).toMatch(/^[1-9][0-9]$/);
			// Every one is a callsign a guest could have typed.
			expect(cleanCallsign(callsign)).toBe(callsign);
		}
		expect(seen.size).toBeGreaterThan(450);
	});

	it('come from lists with no repeats and no word the filter refuses', () => {
		expect(new Set(RADIO).size).toBe(RADIO.length);
		expect(new Set(NATURE).size).toBe(NATURE.length);
		for (const word of [...RADIO, ...NATURE]) {
			expect(cleanCallsign(`${word} 10`), word).toBe(`${word} 10`);
			expect(`Whiskey ${word} 99`.length, word).toBeLessThanOrEqual(CALLSIGN_MAX);
		}
	});
});

describe('cleanCallsign', () => {
	it('keeps a callsign trimmed, normalized and single-spaced', () => {
		expect(cleanCallsign('  Night   Owl  ')).toBe('Night Owl');
		// A pasted line break is a space like any other: a callsign is one line.
		expect(cleanCallsign('Night\tOwl\nSeven')).toBe('Night Owl Seven');
		// Full-width letters are their plain ones (NFKC).
		expect(cleanCallsign('ＲＯＧＥＲ')).toBe('ROGER');
		expect(cleanCallsign("O'Brien-Smith Jr.")).toBe("O'Brien-Smith Jr.");
		expect(cleanCallsign('Zoë 7')).toBe('Zoë 7');
		expect(cleanCallsign('たなか')).toBe('たなか');
	});

	it('holds a callsign to its length in characters', () => {
		expect(cleanCallsign('A')).toBeNull();
		expect(cleanCallsign('A'.repeat(CALLSIGN_MIN))).toBe('A'.repeat(CALLSIGN_MIN));
		expect(cleanCallsign('A'.repeat(CALLSIGN_MAX))).toBe('A'.repeat(CALLSIGN_MAX));
		expect(cleanCallsign('A'.repeat(CALLSIGN_MAX + 1))).toBeNull();
		expect(cleanCallsign('')).toBeNull();
		expect(cleanCallsign('   ')).toBeNull();
		expect(cleanCallsign('A'.repeat(10_000))).toBeNull();
	});

	it('refuses anything but letters and digits with single separators', () => {
		for (const text of [
			'Night  -  Owl',
			'-Owl',
			'Owl--Owl',
			'<b>Owl</b>',
			'owl@example.com',
			'https://example.com',
			'Owl 🦉',
			'Owl‮лwO',
			'Owl\u0000',
			'..'
		]) {
			expect(cleanCallsign(text), JSON.stringify(text)).toBeNull();
		}
	});

	it('refuses blocked words, however they are spelled', () => {
		for (const text of ['Shit Head', 'sh1t', 'S H I T', 's.h.i.t', 'Fuçk', 'BigDick99', 'n4zi']) {
			expect(cleanCallsign(text), text).toBeNull();
		}
		// Ordinary words that hold a blocked fragment pass, each word read on its own.
		for (const text of ['Peacock', 'Cocktail Hour', 'Grape Soda', 'Lunar Seal', 'Scunthorpe']) {
			expect(cleanCallsign(text), text).toBe(text);
		}
	});

	it('refuses a name that claims a role the server gives', () => {
		for (const text of ['Host', 'the HOST', 'Admin', 'Moderator 7', 'HollerKey', 'h0st', 'Staff']) {
			expect(cleanCallsign(text), text).toBeNull();
		}
		for (const text of ['Ghost', 'Hostel', 'Modest', 'Systematic']) {
			expect(cleanCallsign(text), text).toBe(text);
		}
	});
});
