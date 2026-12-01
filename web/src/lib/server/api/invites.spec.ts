// Invite codes (P2.1, P2.2): 96 random bits, or a short spoken code, kept only as a hash.
import { describe, expect, it } from 'vitest';
import {
	INVITE_CODE,
	inviteHash,
	inviteId,
	inviteLink,
	invitePath,
	kindOf,
	lookupHash,
	MemoryInvites,
	newInvite,
	newInviteCode,
	newSpokenCode,
	normalSpokenCode,
	SPOKEN_ALPHABET,
	spokenHash,
	usable,
	type InvitePolicy
} from './invites.ts';

const ROOM = 'r_AAAAAAAAAAAAAAAA';
const NOW = 1_800_000_000;
const forever: InvitePolicy = { expiresIn: null, maxUses: null };

function issue(invites: MemoryInvites, policy = forever, spoken = false, room = ROOM) {
	const made = newInvite(room, policy, spoken, NOW);
	invites.add(made.record);
	return made;
}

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

	it('are named by an id that is neither the code nor its hash', () => {
		const code = newInviteCode();
		const id = inviteId(inviteHash(code));
		expect(id).toMatch(/^[A-Za-z0-9_-]{16}$/);
		expect(id).not.toBe(code);
		expect(inviteHash(code)).not.toContain(id);
		expect(inviteId(inviteHash(code))).toBe(id);
	});
});

describe('spoken codes', () => {
	it('are XXXX-XXXX from 30 characters none of which reads like another', () => {
		expect(SPOKEN_ALPHABET).toHaveLength(30);
		for (const confusable of '01ILOU') expect(SPOKEN_ALPHABET).not.toContain(confusable);
		const codes = new Set(Array.from({ length: 2000 }, newSpokenCode));
		expect(codes.size).toBe(2000);
		const seen = new Set<string>();
		for (const code of codes) {
			expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
			for (const char of code.replace('-', '')) seen.add(char);
		}
		// Every character turns up: the draw covers the whole alphabet.
		expect(seen.size).toBe(30);
	});

	it('are read as typed: either case, with a hyphen, a space or neither', () => {
		expect(normalSpokenCode('ab3d-ef7h')).toBe('AB3D-EF7H');
		expect(normalSpokenCode('AB3D EF7H')).toBe('AB3D-EF7H');
		expect(normalSpokenCode('ab3def7h')).toBe('AB3D-EF7H');
		for (const wrong of ['AB3D-EF7', 'AB0D-EF7H', 'ABID-EF7H', 'AB3D--EF7H', 'AB3D-EF7HJ', '']) {
			expect(normalSpokenCode(wrong)).toBeNull();
		}
	});

	it('are looked up apart from links, under their own purpose', () => {
		const code = newInviteCode();
		expect(lookupHash(code)).toEqual({ hash: inviteHash(code), spoken: false });
		expect(lookupHash('ab3d ef7h')).toEqual({ hash: spokenHash('AB3D-EF7H'), spoken: true });
		expect(spokenHash('AB3D-EF7H')).not.toBe(inviteHash('AB3D-EF7H'));
		expect(lookupHash('not a code')).toBeNull();
		expect(lookupHash(`${code}x`)).toBeNull();
	});
});

describe('link policies', () => {
	it('make each kind of invite', () => {
		expect(kindOf(forever)).toBe('permanent');
		expect(kindOf({ expiresIn: 900, maxUses: null })).toBe('expiring');
		expect(kindOf({ expiresIn: null, maxUses: 1 })).toBe('one_time');
		expect(kindOf({ expiresIn: 3600, maxUses: 1 })).toBe('one_time');
		expect(kindOf({ expiresIn: null, maxUses: 5 })).toBe('max_uses');
	});

	it('stop at their time and their count', () => {
		const expiring = newInvite(ROOM, { expiresIn: 900, maxUses: null }, false, NOW).record;
		expect(expiring.expiresAt).toBe(NOW + 900);
		expect(usable(expiring, NOW + 899)).toBe(true);
		expect(usable(expiring, NOW + 900)).toBe(false);
		const counted = newInvite(ROOM, { expiresIn: null, maxUses: 3 }, false, NOW).record;
		counted.uses = 2;
		expect(usable(counted, NOW)).toBe(true);
		counted.uses = 3;
		expect(usable(counted, NOW)).toBe(false);
		const revoked = newInvite(ROOM, forever, false, NOW).record;
		revoked.revoked = true;
		expect(usable(revoked, NOW)).toBe(false);
	});

	it('show on the wire with their codes, their limits and their id', () => {
		const made = newInvite(ROOM, { expiresIn: 3600, maxUses: 5 }, true, NOW);
		expect(inviteLink(made.record, made.code, made.spoken)).toEqual({
			id: inviteId(made.record.codeHash),
			code: made.code,
			path: `/r/${made.code}`,
			kind: 'max_uses',
			spoken: made.spoken,
			expires_at: NOW + 3600,
			max_uses: 5
		});
		expect(made.spoken).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
		expect(made.record.spokenHash).toBe(spokenHash(made.spoken as string));
		expect(JSON.stringify(made.record)).not.toContain(made.code);
		expect(JSON.stringify(made.record)).not.toContain(made.spoken as string);
	});
});

describe('the invites of ephemeral rooms', () => {
	it('find a room by its code, and nothing by a code never made or of the wrong shape', () => {
		const invites = new MemoryInvites();
		const { code, record } = issue(invites);
		expect(invites.find(code, NOW)).toBe(record);
		expect(invites.find(newInviteCode(), NOW)).toBeNull();
		expect(invites.find(`${code}x`, NOW)).toBeNull();
		invites.use(record, NOW);
		invites.use(record, NOW);
		expect(invites.find(code, NOW)).toBe(record);
	});

	it('find the same invite by its spoken code, as typed', () => {
		const invites = new MemoryInvites();
		const { code, spoken, record } = issue(invites, forever, true);
		expect(invites.find((spoken as string).toLowerCase().replace('-', ' '), NOW)).toBe(record);
		// A link's code is never read as a spoken one, nor the other way.
		expect(invites.find(code, NOW)).toBe(record);
		expect(invites.find(newSpokenCode(), NOW)).toBeNull();
	});

	it('let a one-time code in once, and a counted one so many times', () => {
		const invites = new MemoryInvites();
		const once = issue(invites, { expiresIn: null, maxUses: 1 }, true);
		invites.use(once.record, NOW);
		expect(invites.find(once.code, NOW)).toBeNull();
		expect(invites.find(once.spoken as string, NOW)).toBeNull();
		const three = issue(invites, { expiresIn: null, maxUses: 3 });
		for (let i = 0; i < 3; i += 1) {
			expect(invites.find(three.code, NOW)).toBe(three.record);
			invites.use(three.record, NOW);
		}
		expect(invites.find(three.code, NOW)).toBeNull();
		expect(invites.size).toBe(0);
	});

	it('let an expiring code in until its time', () => {
		const invites = new MemoryInvites();
		const { code, record } = issue(invites, { expiresIn: 900, maxUses: null });
		expect(invites.find(code, NOW + 899)).toBe(record);
		expect(invites.find(code, NOW + 900)).toBeNull();
		expect(invites.ofRoom(ROOM, NOW + 900)).toEqual([]);
		expect(invites.size).toBe(0);
	});

	it('revoke one invite by its id, and no invite of another room', () => {
		const invites = new MemoryInvites();
		const kept = issue(invites);
		const gone = issue(invites, forever, true);
		const other = issue(invites, forever, false, 'r_BBBBBBBBBBBBBBBB');
		const id = inviteId(gone.record.codeHash);
		expect(invites.revoke('r_BBBBBBBBBBBBBBBB', id, NOW)).toBe(false);
		expect(invites.revoke(ROOM, id, NOW)).toBe(true);
		expect(invites.revoke(ROOM, id, NOW)).toBe(false);
		expect(invites.find(gone.code, NOW)).toBeNull();
		expect(invites.find(gone.spoken as string, NOW)).toBeNull();
		// A join that found the invite before it was revoked finds it unusable.
		expect(usable(gone.record, NOW)).toBe(false);
		expect(invites.find(kept.code, NOW)).toBe(kept.record);
		expect(invites.ofRoom(ROOM, NOW)).toEqual([kept.record]);
		expect(invites.find(other.code, NOW)).toBe(other.record);
	});

	it('forget every code of a room that closed', () => {
		const invites = new MemoryInvites();
		const first = issue(invites);
		issue(invites, { expiresIn: null, maxUses: 1 }, true);
		const other = issue(invites, forever, false, 'r_BBBBBBBBBBBBBBBB');
		invites.forgetRoom(ROOM);
		expect(invites.find(first.code, NOW)).toBeNull();
		expect(usable(first.record, NOW)).toBe(false);
		expect(invites.find(other.code, NOW)).toBe(other.record);
		expect(invites.size).toBe(1);
	});
});
