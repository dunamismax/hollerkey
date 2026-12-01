/**
 * Invite codes (P2.1, P2.2, D-5): the ways into a room.
 *
 * A link's code is 96 random bits in base64url, 16 characters, shown as a link
 * `/r/<code>`. An invite may also carry a short spoken code, `XXXX-XXXX` from
 * {@link SPOKEN_ALPHABET} (30 characters, without `0`, `O`, `1`, `I`, `L` or
 * `U`), about 39 bits: read aloud or typed, and opening the same invite as its
 * link. The server keeps only the SHA-256 of each code under a purpose prefix
 * (`invite:v1:`, and `invite:v1:spoken:` for a spoken code), in memory for an
 * ephemeral room and in `room_invites` for a Persistent Channel, so a copy of
 * the database or of the process's memory opens no room. A lookup goes by that
 * hash: how long it takes says nothing about any stored code, and the found
 * hash is compared again in constant time (`sameText`). A code that is
 * unknown, used up, expired or revoked gets the same answer as one never made.
 *
 * Four kinds (D-5): `permanent` (until it is revoked, or its ephemeral room
 * burns), `expiring` (15 minutes, an hour or a day), `one_time` (used up by
 * the first person who joins through it: Drop a Line's) and `max_uses` (by the
 * n-th). A one-time or counted invite may expire as well. An invite is named
 * outside the server by an id derived from its hash ({@link inviteId}), which
 * opens nothing.
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type * as p from '../../protocol-v1.ts';
import { INVITE_CODE, normalSpokenCode, SPOKEN_ALPHABET } from '../../room/codes.ts';
import { sameText } from './auth.ts';

export { INVITE_CODE, normalSpokenCode, SPOKEN_ALPHABET, SPOKEN_CODE } from '../../room/codes.ts';

/** How long an expiring invite may last, in seconds: 15 minutes, an hour or a day. */
export const INVITE_LIFETIMES = [900, 3600, 86_400] as const;

/** The most people a counted invite lets in. */
export const MAX_INVITE_USES = 100;

/** The most invites a room holds that still work. */
export const INVITES_PER_ROOM = 64;

/** A new link code: 96 bits from `node:crypto`. */
export function newInviteCode(): string {
	return randomBytes(12).toString('base64url');
}

/** A new spoken code, `XXXX-XXXX`, each character uniform over the alphabet. */
export function newSpokenCode(): string {
	let code = '';
	for (let i = 0; i < 8; i += 1) {
		if (i === 4) code += '-';
		code += SPOKEN_ALPHABET[randomInt(SPOKEN_ALPHABET.length)];
	}
	return code;
}

/** What is kept of a link's code. */
export function inviteHash(code: string): string {
	return createHash('sha256').update(`invite:v1:${code}`, 'utf8').digest('hex');
}

/** What is kept of a spoken code, given in its one form. */
export function spokenHash(code: string): string {
	return createHash('sha256').update(`invite:v1:spoken:${code}`, 'utf8').digest('hex');
}

/**
 * The hash a client's code is looked up by, a link's or a spoken one's, or
 * null when it is neither: then there is nothing to look up.
 */
export function lookupHash(code: string): { hash: string; spoken: boolean } | null {
	if (INVITE_CODE.test(code)) return { hash: inviteHash(code), spoken: false };
	const spoken = normalSpokenCode(code);
	return spoken === null ? null : { hash: spokenHash(spoken), spoken: true };
}

/** The name an invite is revoked by: derived from its hash, it opens nothing. */
export function inviteId(codeHash: string): string {
	return createHash('sha256')
		.update(`invite-id:v1:${codeHash}`, 'utf8')
		.digest('base64url')
		.slice(0, 16);
}

/** A link's path on the server's own origin. */
export function invitePath(code: string): string {
	return `/r/${code}`;
}

/** An invite as the room server holds it, without its codes. */
export interface InviteRecord {
	roomId: string;
	codeHash: string;
	/** The hash of its spoken code, or null without one. */
	spokenHash: string | null;
	kind: p.InviteKind;
	/** How many people have joined through it. */
	uses: number;
	/** How many may: 1 for a one-time invite, n for a counted one, else null. */
	maxUses: number | null;
	/** When it stops working, in seconds since the epoch, or null. */
	expiresAt: number | null;
	/** Revoked by the host, or by a rotation: it works no more. */
	revoked?: boolean;
}

/** What someone asks of a new invite. */
export interface InvitePolicy {
	/** Seconds it lasts, one of {@link INVITE_LIFETIMES}, or null for as long as the room. */
	expiresIn: number | null;
	/** How many people it lets in, 1 to {@link MAX_INVITE_USES}, or null for anyone. */
	maxUses: number | null;
}

/** The kind an invite of a policy is. */
export function kindOf(policy: InvitePolicy): p.InviteKind {
	if (policy.maxUses === 1) return 'one_time';
	if (policy.maxUses !== null) return 'max_uses';
	return policy.expiresIn === null ? 'permanent' : 'expiring';
}

/** A new invite's record and its codes, which the server forgets once it answers. */
export function newInvite(
	roomId: string,
	policy: InvitePolicy,
	spoken: boolean,
	now: number
): { record: InviteRecord; code: string; spoken: string | null } {
	const code = newInviteCode();
	const spokenCode = spoken ? newSpokenCode() : null;
	return {
		code,
		spoken: spokenCode,
		record: {
			roomId,
			codeHash: inviteHash(code),
			spokenHash: spokenCode === null ? null : spokenHash(spokenCode),
			kind: kindOf(policy),
			uses: 0,
			maxUses: policy.maxUses,
			expiresAt: policy.expiresIn === null ? null : Math.floor(now) + policy.expiresIn
		}
	};
}

/** Whether an invite still lets someone in at `now` (seconds since the epoch). */
export function usable(invite: InviteRecord, now: number): boolean {
	if (invite.revoked) return false;
	if (invite.expiresAt !== null && invite.expiresAt <= now) return false;
	return invite.maxUses === null || invite.uses < invite.maxUses;
}

/** An invite as the protocol shows it, with the codes it was made with. */
export function inviteLink(
	record: InviteRecord,
	code: string,
	spoken: string | null
): p.InviteLink {
	return {
		id: inviteId(record.codeHash),
		code,
		path: invitePath(code),
		kind: record.kind,
		spoken,
		expires_at: record.expiresAt,
		max_uses: record.maxUses
	};
}

/** The invites of ephemeral rooms, in memory alone (D-6), by the hashes of their codes. */
export class MemoryInvites {
	readonly #byHash = new Map<string, InviteRecord>();

	/** Keep a new invite's record. */
	add(record: InviteRecord): void {
		this.#byHash.set(record.codeHash, record);
		if (record.spokenHash !== null) this.#byHash.set(record.spokenHash, record);
	}

	/** The usable invite a code, a link's or a spoken one, opens at `now`, or null. */
	find(code: string, now: number): InviteRecord | null {
		const asked = lookupHash(code);
		if (asked === null) return null;
		const found = this.#byHash.get(asked.hash);
		if (!found) return null;
		const kept = asked.spoken ? found.spokenHash : found.codeHash;
		return kept !== null && sameText(kept, asked.hash) && usable(found, now) ? found : null;
	}

	/** Someone joined through the invite: one used up is gone from now. */
	use(record: InviteRecord, now: number): void {
		record.uses += 1;
		if (!usable(record, now)) this.#forget(record);
	}

	/** The room's invites that still work at `now`; those that do not are forgotten. */
	ofRoom(roomId: string, now: number): InviteRecord[] {
		const found = new Set<InviteRecord>();
		for (const record of this.#byHash.values()) {
			if (record.roomId !== roomId) continue;
			if (usable(record, now)) found.add(record);
			else this.#forget(record);
		}
		return [...found];
	}

	/** Revoke one invite of a room by its id; false if the room has no such invite. */
	revoke(roomId: string, id: string, now: number): boolean {
		for (const record of this.ofRoom(roomId, now)) {
			if (!sameText(inviteId(record.codeHash), id)) continue;
			record.revoked = true;
			this.#forget(record);
			return true;
		}
		return false;
	}

	/** Revoke every invite of a room, as a rotation or the room's close does. */
	forgetRoom(roomId: string): void {
		for (const record of this.#byHash.values()) {
			if (record.roomId !== roomId) continue;
			record.revoked = true;
			this.#forget(record);
		}
	}

	#forget(record: InviteRecord): void {
		this.#byHash.delete(record.codeHash);
		if (record.spokenHash !== null) this.#byHash.delete(record.spokenHash);
	}

	/** How many invites are kept. */
	get size(): number {
		return new Set(this.#byHash.values()).size;
	}
}
