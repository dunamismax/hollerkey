/**
 * Invite codes (P2.1, D-5): the way into a room.
 *
 * A code is 96 random bits in base64url, 16 characters, shown as a link
 * `/r/<code>`. The server keeps only the SHA-256 of the code under a purpose
 * prefix (`invite:v1:`), in memory for an ephemeral room and in
 * `room_invites` for a Persistent Channel, so a copy of the database or of the
 * process's memory opens no room. A lookup goes by that hash: how long it takes
 * says nothing about any stored code, and the found hash is compared again in
 * constant time (`sameText`). A code that is unknown, used up, expired or
 * revoked gets the same answer as one never made.
 *
 * P2.1 makes two kinds: a permanent link with each room, and Drop a Line's
 * one-time link, used up by the first person who joins through it. P2.2 adds
 * spoken codes, expiring and counted links, rotation, revocation and their
 * limits.
 */
import { createHash, randomBytes } from 'node:crypto';
import type * as p from '../../protocol-v1.ts';
import { sameText } from './auth.ts';

/** The shape of a code: what a client may send before any lookup. */
export const INVITE_CODE = /^[A-Za-z0-9_-]{16}$/;

/** A new code: 96 bits from `node:crypto`. */
export function newInviteCode(): string {
	return randomBytes(12).toString('base64url');
}

/** What is kept of a code. */
export function inviteHash(code: string): string {
	return createHash('sha256').update(`invite:v1:${code}`, 'utf8').digest('hex');
}

/** A code's link on the server's own origin. */
export function invitePath(code: string): string {
	return `/r/${code}`;
}

/** An invite as the room server holds it, without its code. */
export interface InviteRecord {
	roomId: string;
	codeHash: string;
	kind: p.InviteKind;
	/** How many people have joined through it. */
	uses: number;
}

/** Whether an invite still lets someone in. */
export function usable(invite: InviteRecord): boolean {
	return invite.kind !== 'one_time' || invite.uses === 0;
}

/** The invites of ephemeral rooms, in memory alone (D-6), by the hash of their code. */
export class MemoryInvites {
	readonly #byHash = new Map<string, InviteRecord>();

	/** Make a code for a room and keep its hash; the code itself is returned and forgotten. */
	issue(roomId: string, kind: p.InviteKind): { code: string; record: InviteRecord } {
		const code = newInviteCode();
		const record: InviteRecord = { roomId, codeHash: inviteHash(code), kind, uses: 0 };
		this.#byHash.set(record.codeHash, record);
		return { code, record };
	}

	/** The usable invite a code opens, or null. */
	find(code: string): InviteRecord | null {
		if (!INVITE_CODE.test(code)) return null;
		const hash = inviteHash(code);
		const found = this.#byHash.get(hash);
		return found && sameText(found.codeHash, hash) && usable(found) ? found : null;
	}

	/** Someone joined through the invite: a one-time code is gone from now. */
	use(record: InviteRecord): void {
		record.uses += 1;
		if (!usable(record)) this.#byHash.delete(record.codeHash);
	}

	/** Forget every invite of a room that closed. */
	forgetRoom(roomId: string): void {
		for (const [hash, record] of this.#byHash) {
			if (record.roomId === roomId) this.#byHash.delete(hash);
		}
	}

	get size(): number {
		return this.#byHash.size;
	}
}
