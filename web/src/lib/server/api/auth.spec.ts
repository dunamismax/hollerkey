import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	COOKIE_NAME,
	isGuestId,
	isLoopback,
	issueSession,
	newGuestId,
	originAllowed,
	publicRef,
	readSession,
	sameText,
	SESSION_SECONDS
} from './auth.ts';

const secret = Buffer.from('a secret for the session tests');
const NOW = 1_800_000_000;

describe('guest ids', () => {
	it('are random and opaque', () => {
		const ids = new Set(Array.from({ length: 200 }, newGuestId));
		expect(ids.size).toBe(200);
		for (const id of ids) expect(isGuestId(id), id).toBe(true);
		expect(isGuestId('p_abcdefghijklmnop')).toBe(false);
		expect(isGuestId('g_short')).toBe(false);
		expect(isGuestId('g_abcdefghijklmno.')).toBe(false);
	});
});

describe('sessions', () => {
	it('are the guest and the time, signed under HollerKey’s own prefix', () => {
		const guestId = newGuestId();
		const cookie = issueSession(secret, guestId, NOW + 0.9);
		const signature = createHmac('sha256', secret)
			.update(`session:s1:${guestId}:${NOW}`)
			.digest('hex');
		expect(cookie).toBe(`s1.${guestId}.${NOW}.${signature}`);
		expect(COOKIE_NAME).toBe('hk_session');
		expect(readSession(secret, cookie, NOW)).toEqual({ guestId, issued: NOW });
	});

	it('refuse anything changed, signed with another secret or not a session', () => {
		const guestId = newGuestId();
		const cookie = issueSession(secret, guestId, NOW);
		const [version, id, issued, signature] = cookie.split('.');
		const other = newGuestId();
		for (const forged of [
			`${version}.${other}.${issued}.${signature}`,
			`${version}.${id}.${Number(issued) + 1}.${signature}`,
			`${version}.${id}.${issued}.${signature.replace(/.$/, (c) => (c === '0' ? '1' : '0'))}`,
			`s2.${id}.${issued}.${signature}`,
			`${version}.${id}.${issued}`,
			`${cookie}.extra`,
			issueSession(Buffer.from('another secret'), guestId, NOW),
			'',
			'x'.repeat(500)
		]) {
			expect(readSession(secret, forged, NOW), forged).toBeNull();
		}
		for (const value of [undefined, null, 7, {}])
			expect(readSession(secret, value, NOW)).toBeNull();
	});

	it('last 180 days and are never from the future', () => {
		const cookie = issueSession(secret, newGuestId(), NOW);
		expect(readSession(secret, cookie, NOW + SESSION_SECONDS)).not.toBeNull();
		expect(readSession(secret, cookie, NOW + SESSION_SECONDS + 1)).toBeNull();
		// A little clock skew between servers is allowed, and no more.
		expect(readSession(secret, cookie, NOW - 300)).not.toBeNull();
		expect(readSession(secret, cookie, NOW - 301)).toBeNull();
	});
});

describe('publicRef', () => {
	it('is the first 16 hex digits of SHA-256 of "ref:" and the id', () => {
		const guestId = 'g_0123456789abcdef';
		expect(publicRef(guestId)).toBe(
			createHash('sha256').update(`ref:${guestId}`).digest('hex').slice(0, 16)
		);
		expect(publicRef(guestId)).not.toContain(guestId.slice(2));
		expect(publicRef(newGuestId())).not.toBe(publicRef(newGuestId()));
	});
});

describe('sameText', () => {
	it('compares whole strings', () => {
		expect(sameText('abc', 'abc')).toBe(true);
		expect(sameText('abc', 'abd')).toBe(false);
		expect(sameText('abc', 'abcd')).toBe(false);
		expect(sameText('', '')).toBe(true);
	});
});

describe('originAllowed', () => {
	it('allows the site’s own pages and clients that are not browsers', () => {
		expect(originAllowed('https://hollerkey.com', 'hollerkey.com')).toBe(true);
		expect(originAllowed('https://HollerKey.com/', 'hollerkey.com')).toBe(true);
		// No Origin: the app, or curl, which carries no visitor's cookie.
		expect(originAllowed(null, 'hollerkey.com')).toBe(true);
		expect(originAllowed(undefined, 'hollerkey.com')).toBe(true);
	});

	it('refuses pages of other sites, and opaque origins', () => {
		expect(originAllowed('https://example.com', 'hollerkey.com')).toBe(false);
		expect(originAllowed('https://hollerkey.com.example.com', 'hollerkey.com')).toBe(false);
		expect(originAllowed('https://hollerkey.com:8443', 'hollerkey.com')).toBe(false);
		expect(originAllowed('null', 'hollerkey.com')).toBe(false);
		expect(originAllowed('https://hollerkey.com', null)).toBe(false);
		// A loopback page may not call the live site.
		expect(originAllowed('http://localhost:5173', 'hollerkey.com')).toBe(false);
	});

	it('allows a loopback page calling a loopback server, and origins named', () => {
		expect(originAllowed('http://localhost:5173', '127.0.0.1:8000')).toBe(true);
		expect(originAllowed('http://[::1]:5173', 'localhost:8000')).toBe(true);
		const allowed = new Set(['https://radio.example.org']);
		expect(originAllowed('https://radio.example.org', 'hollerkey.com', allowed)).toBe(true);
		expect(originAllowed('https://other.example.org', 'hollerkey.com', allowed)).toBe(false);
	});
});

describe('isLoopback', () => {
	it('reads a host with or without a port', () => {
		for (const host of ['localhost', 'localhost:8000', 'app.localhost', '127.0.0.1:1', '[::1]:9']) {
			expect(isLoopback(host), host).toBe(true);
		}
		for (const host of ['hollerkey.com', 'localhost.example.com', '10.0.0.1:80', '']) {
			expect(isLoopback(host), host).toBe(false);
		}
	});
});
