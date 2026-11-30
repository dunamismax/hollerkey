import { describe, expect, it } from 'vitest';
import { originOf, originsOf } from './origins.ts';

describe('the origins voice signalling admits', () => {
	it('writes a web origin as a handshake sends it', () => {
		expect(originOf('https://hollerkey.com')).toBe('https://hollerkey.com');
		expect(originOf('https://hollerkey.com/')).toBe('https://hollerkey.com');
		expect(originOf('http://127.0.0.1:4391')).toBe('http://127.0.0.1:4391');
		expect(originOf('HTTPS://HollerKey.com:443')).toBe('https://hollerkey.com');
	});

	it("keeps the app's own scheme as WebKit sends it, never as null", () => {
		expect(new URL('hollerkey-voice://app').origin).toBe('null');
		expect(originOf('hollerkey-voice://app')).toBe('hollerkey-voice://app');
		expect(originOf('hollerkey-voice://app/')).toBe('hollerkey-voice://app');
		expect([...originsOf(['https://hollerkey.com', 'hollerkey-voice://app'])]).toEqual([
			'https://hollerkey.com',
			'hollerkey-voice://app'
		]);
	});

	it('refuses what is not an origin', () => {
		expect(() => originOf('https://hollerkey.com/voice')).toThrow();
		expect(() => originOf('https://hollerkey.com/?a=1')).toThrow();
		expect(() => originOf('hollerkey-voice://app/index.html')).toThrow();
		expect(() => originOf('hollerkey-voice://app:4000')).toThrow();
		expect(() => originOf('null')).toThrow();
		expect(() => originOf('data:text/html,hi')).toThrow();
	});
});
