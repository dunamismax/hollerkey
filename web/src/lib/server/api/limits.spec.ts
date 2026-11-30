import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS, Limiters, RateLimiter, UNLIMITED } from './limits.ts';

describe('RateLimiter', () => {
	it('lets a key spend its burst, then refills at the rate', () => {
		let now = 100;
		const limiter = new RateLimiter(2, 3, () => now);
		expect([1, 2, 3, 4].map(() => limiter.allow('a'))).toEqual([true, true, true, false]);
		expect(limiter.retryAfter('a')).toBeCloseTo(0.5);
		// Another key has a bucket of its own.
		expect(limiter.allow('b')).toBe(true);
		now += 0.5;
		expect(limiter.allow('a')).toBe(true);
		expect(limiter.allow('a')).toBe(false);
		// A long wait fills the bucket to its burst and no further.
		now += 3600;
		expect([1, 2, 3, 4].map(() => limiter.allow('a'))).toEqual([true, true, true, false]);
		expect(limiter.retryAfter('never seen')).toBe(0);
	});

	it('forgets a key whose bucket is full again', () => {
		let now = 0;
		const limiter = new RateLimiter(1, 5, () => now);
		for (let i = 0; i < 1000; i++) limiter.allow(`key ${i}`);
		expect(limiter.size).toBe(1000);
		now += 61;
		limiter.allow('one more');
		expect(limiter.size).toBe(1);
	});

	it('needs a positive rate and a burst of at least one', () => {
		expect(() => new RateLimiter(0, 5)).toThrow();
		expect(() => new RateLimiter(1, 0)).toThrow();
	});
});

describe('Limiters', () => {
	it('gives every socket a bucket of its own', () => {
		let now = 0;
		const limiters = new Limiters({
			...DEFAULT_LIMITS,
			socketRate: 1,
			socketBurst: 2,
			clock: () => now
		});
		const [first, second] = [limiters.socket(), limiters.socket()];
		expect([first.allow('m'), first.allow('m'), first.allow('m')]).toEqual([true, true, false]);
		expect(second.allow('m')).toBe(true);
		now += 1;
		expect(first.allow('m')).toBe(true);
	});

	it('can be turned off for tests', () => {
		const limiters = new Limiters(UNLIMITED);
		for (let i = 0; i < 10_000; i++) expect(limiters.http.allow('k')).toBe(true);
	});
});
