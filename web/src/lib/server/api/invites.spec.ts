// Invite codes (P2.1): 96 random bits, kept only as a hash.
import { describe, expect, it } from 'vitest';
import { INVITE_CODE, inviteHash, invitePath, MemoryInvites, newInviteCode } from './invites.ts';

describe('invite codes', () => {
	it('are 16 base64url characters, never the same twice', () => {
		const codes = new Set(Array.from({ length: 1000 }, newInviteCode));
		expect(codes.size).toBe(1000);
		for (const code of codes) expect(code).toMatch(INVITE_CODE);
		expect(invitePath('pQ7xT2mN9aBcDeF0')).toBe('/r/pQ7xT2mN9aBcDeF0');
	});

	it('are kept as a SHA-256 under their own purpose, which does not hold the code', () => {
		const code = newInviteCode();
		expect(inviteHash(code)).toMatch(/^[0-9a-f]{64}$/);
		expect(inviteHash(code)).not.toContain(code);
		expect(inviteHash(code)).not.toBe(inviteHash(code.slice(1) + 'A'));
	});
});

describe('the invites of ephemeral rooms', () => {
	it('find a room by its code, and nothing by a code never made or of the wrong shape', () => {
		const invites = new MemoryInvites();
		const { code, record } = invites.issue('r_AAAAAAAAAAAAAAAA', 'permanent');
		expect(invites.find(code)).toBe(record);
		expect(JSON.stringify(record)).not.toContain(code);
		expect(invites.find(newInviteCode())).toBeNull();
		expect(invites.find(`${code}x`)).toBeNull();
		invites.use(record);
		invites.use(record);
		expect(invites.find(code)).toBe(record);
	});

	it('let a one-time code in once', () => {
		const invites = new MemoryInvites();
		const { code, record } = invites.issue('r_AAAAAAAAAAAAAAAA', 'one_time');
		invites.use(record);
		expect(invites.find(code)).toBeNull();
		expect(invites.size).toBe(0);
	});

	it('forget every code of a room that closed', () => {
		const invites = new MemoryInvites();
		const first = invites.issue('r_AAAAAAAAAAAAAAAA', 'permanent');
		invites.issue('r_AAAAAAAAAAAAAAAA', 'one_time');
		const other = invites.issue('r_BBBBBBBBBBBBBBBB', 'permanent');
		invites.forgetRoom('r_AAAAAAAAAAAAAAAA');
		expect(invites.find(first.code)).toBeNull();
		expect(invites.find(other.code)).toBe(other.record);
		expect(invites.size).toBe(1);
	});
});
