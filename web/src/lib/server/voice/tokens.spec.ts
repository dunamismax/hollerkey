import { describe, expect, it } from 'vitest';
import { issueSession, publicRef } from '../api/auth.ts';
import { TOKEN_SECONDS, TokenLedger, issueToken, readToken, voiceKey } from './tokens.ts';

const secret = new TextEncoder().encode('a site secret for the voice token tests');
const key = voiceKey(secret);
const guestId = 'g_abcdefghijklmnop';
const grant = { room: 'Rm1x-2_yZ0aQ', member: 3, publicRef: publicRef(guestId) };
const now = 1_800_000_000;

describe('voice tokens', () => {
	it('names the room, member and public reference, for sixty seconds', () => {
		const token = issueToken(key, grant, now);
		expect(token).toMatch(
			/^v1\.Rm1x-2_yZ0aQ\.3\.[0-9a-f]{16}\.1800000060\.[\w-]{22}\.[0-9a-f]{64}$/
		);
		const read = readToken(key, token, grant.room, now + 59);
		expect(read).toEqual({ ...grant, expires: now + TOKEN_SECONDS, nonce: token.split('.')[5] });
	});

	it('is signed with a key derived from the secret, never the secret itself', () => {
		expect(Buffer.from(key).equals(Buffer.from(secret))).toBe(false);
		expect(key).toHaveLength(32);
		const token = issueToken(key, grant, now);
		expect(readToken(secret, token, grant.room, now)).toBe('forged');
		expect(readToken(voiceKey(new TextEncoder().encode('another')), token, grant.room, now)).toBe(
			'forged'
		);
	});

	it('refuses a forged token', () => {
		const token = issueToken(key, grant, now);
		const parts = token.split('.');
		// Another member, guest, expiry or nonce under the same signature.
		for (const [at, value] of [
			[2, '4'],
			[3, publicRef('g_someone-else-entir')],
			[4, String(now + 30)],
			[5, 'A'.repeat(22)]
		] as const) {
			const forged = [...parts];
			forged[at] = value;
			expect(readToken(key, forged.join('.'), grant.room, now), `field ${at}`).toBe('forged');
		}
		const flipped = parts[6].slice(0, -1) + (parts[6].endsWith('0') ? '1' : '0');
		expect(readToken(key, [...parts.slice(0, 6), flipped].join('.'), grant.room, now)).toBe(
			'forged'
		);
	});

	it('refuses a token for another room', () => {
		const token = issueToken(key, grant, now);
		expect(readToken(key, token, 'another-room', now)).toBe('other-room');
		expect(readToken(key, token, undefined, now)).toBe('other-room');
	});

	it('refuses an expired token, and one that claims too long a life', () => {
		const token = issueToken(key, grant, now);
		expect(readToken(key, token, grant.room, now + TOKEN_SECONDS)).toBe('expired');
		expect(readToken(key, token, grant.room, now + 3600)).toBe('expired');
		// Issued for an hour: no room server does that, so it is refused even signed.
		const long = issueToken(key, grant, now + 3600);
		expect(readToken(key, long, grant.room, now)).toBe('expired');
	});

	it('refuses what is not a token', () => {
		for (const value of [
			undefined,
			42,
			'',
			'v1',
			issueToken(key, grant, now).replace(/^v1/, 'v2'),
			`${issueToken(key, grant, now)}.extra`,
			'x'.repeat(300)
		]) {
			expect(readToken(key, value, grant.room, now)).toBe('malformed');
		}
		// A session cookie, signed with the site's secret, is not a token either.
		expect(readToken(key, issueSession(secret, guestId, now), grant.room, now)).toBe('malformed');
		expect(() => issueToken(key, { ...grant, publicRef: guestId }, now)).toThrow();
		expect(() => issueToken(key, { ...grant, room: 'a.b' }, now)).toThrow();
		expect(() => issueToken(key, { ...grant, member: 1000 }, now)).toThrow();
		expect(() => issueToken(key, { ...grant, member: -1 }, now)).toThrow();
	});

	it('admits a token once', () => {
		const ledger = new TokenLedger();
		const token = readToken(key, issueToken(key, grant, now), grant.room, now);
		if (typeof token === 'string') throw new Error(token);
		expect(ledger.admit(token, now)).toBe(true);
		expect(ledger.admit(token, now + 1)).toBe(false);
		expect(ledger.admit(token, now + 59)).toBe(false);
		// Another token for the same member is fine.
		const again = readToken(key, issueToken(key, grant, now + 1), grant.room, now + 1);
		if (typeof again === 'string') throw new Error(again);
		expect(ledger.admit(again, now + 1)).toBe(true);
		// Expired tokens are forgotten, since they are refused anyway.
		expect(ledger.size).toBe(2);
		ledger.admit(
			readToken(key, issueToken(key, grant, now + 200), grant.room, now + 200) as never,
			now + 200
		);
		expect(ledger.size).toBe(1);
	});
});
