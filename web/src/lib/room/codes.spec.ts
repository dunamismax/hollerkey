// What people type to get into a room (P2.2): a spoken code, a link's code, or a pasted link.
import { describe, expect, it } from 'vitest';
import { enteredCode, normalSpokenCode } from './codes.ts';

describe('codes people enter', () => {
	it('reads a spoken code however it was typed', () => {
		for (const typed of ['k7qm-4tzx', 'K7QM 4TZX', ' k7qm4tzx ']) {
			expect(normalSpokenCode(typed)).toBe('K7QM-4TZX');
			expect(enteredCode(typed)).toEqual({ code: 'K7QM-4TZX', fragment: '' });
		}
	});

	it('takes a link’s code, or a pasted link with its fragment', () => {
		expect(enteredCode('pQ7xT2mN9aBcDeF0')).toEqual({ code: 'pQ7xT2mN9aBcDeF0', fragment: '' });
		expect(enteredCode('https://hollerkey.com/r/pQ7xT2mN9aBcDeF0#k=abc')).toEqual({
			code: 'pQ7xT2mN9aBcDeF0',
			fragment: '#k=abc'
		});
	});

	it('refuses anything else', () => {
		for (const typed of [
			'',
			'K7QM-4TZ',
			'K0QM-4TZX',
			'hello there',
			'https://example.com/r/short'
		]) {
			expect(enteredCode(typed)).toBeNull();
		}
	});
});
