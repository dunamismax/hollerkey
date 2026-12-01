import { describe, expect, it } from 'vitest';
import { admits, originOf, originsOf } from './origins.ts';

describe('the origins voice signalling admits', () => {
	it('writes a web origin as a handshake sends it', () => {
		expect(originOf('https://hollerkey.com')).toBe('https://hollerkey.com');
		expect(originOf('https://hollerkey.com/')).toBe('https://hollerkey.com');
		expect(originOf('http://127.0.0.1:4391')).toBe('http://127.0.0.1:4391');
		expect(originOf('HTTPS://HollerKey.com:443')).toBe('https://hollerkey.com');
	});

	it('refuses what is not a web origin', () => {
		expect(() => originOf('https://hollerkey.com/voice')).toThrow();
		expect(() => originOf('https://hollerkey.com/?a=1')).toThrow();
		// The retired web-view bridge's scheme (D-11): nothing sends it now.
		expect(() => originOf('hollerkey-voice://app')).toThrow();
		expect(() => originOf('null')).toThrow();
		expect(() => originOf('data:text/html,hi')).toThrow();
	});

	it('admits its own origins and a handshake with none, never another or null', () => {
		const origins = originsOf(['https://hollerkey.com']);
		expect(admits(origins, 'https://hollerkey.com')).toBe(true);
		// The app's native voice sends no Origin; a browser always sends one.
		expect(admits(origins, undefined)).toBe(true);
		expect(admits(origins, 'https://example.com')).toBe(false);
		expect(admits(origins, 'null')).toBe(false);
		expect(admits(origins, '')).toBe(false);
	});
});
