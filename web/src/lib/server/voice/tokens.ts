// Voice tokens (P1.4): what lets a client into a room's voice. The room server
// issues one to a member of the room (P2.1), and the voice service admits a
// socket only with one: genuine, for the room the socket asks to join, not
// expired, and never used before.
//
//   v1.<room>.<member>.<publicRef>.<expires>.<nonce>.<signature>
//
// `publicRef` is the guest's public reference (auth.ts `publicRef`), the name
// the group's leaves carry, never the guest id behind the session cookie, and
// `member` is their member number in the room. The signature is HMAC-SHA256
// over the same fields under the voice key, and the signed text starts
// `voice:v1:`, so no other value the site signs can pass as a token.
//
// The voice key is derived from the site's secret (`voiceKey`), so the voice
// service, which faces the internet on a UDP port, never holds the secret that
// signs session cookies: a compromise of it cannot forge a guest's session.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// A token lives at most this long from when it is issued.
export const TOKEN_SECONDS = 60;
const VERSION = 'v1';
const KEY_LABEL = 'hollerkey voice token key v1';

// What a room id, a member number and a public reference look like on the wire.
export const ROOM = /^[A-Za-z0-9_-]{1,64}$/;
export const MEMBER = /^(0|[1-9][0-9]{0,2})$/;
export const PUBLIC_REF = /^[0-9a-f]{16}$/;
const NONCE = /^[A-Za-z0-9_-]{22}$/;
const SIGNATURE = /^[0-9a-f]{64}$/;

export type VoiceGrant = { room: string; member: number; publicRef: string };
export type VoiceToken = VoiceGrant & { expires: number; nonce: string };

export type TokenRefusal = 'malformed' | 'forged' | 'other-room' | 'expired' | 'reused';

// The key tokens are signed with, from the site's secret (the bytes runtime.ts loads).
export function voiceKey(siteSecret: Uint8Array): Buffer {
	return createHmac('sha256', siteSecret).update(KEY_LABEL, 'utf8').digest();
}

function sign(key: Uint8Array, fields: string[]): string {
	return createHmac('sha256', key)
		.update(`voice:${fields.join(':')}`, 'utf8')
		.digest('hex');
}

// A token for one member of a room, good for TOKEN_SECONDS from `now` (seconds).
export function issueToken(key: Uint8Array, grant: VoiceGrant, now: number): string {
	if (
		!ROOM.test(grant.room) ||
		!MEMBER.test(String(grant.member)) ||
		!PUBLIC_REF.test(grant.publicRef)
	) {
		throw new Error('not a room, member and public reference a token can name');
	}
	const fields = [
		VERSION,
		grant.room,
		String(grant.member),
		grant.publicRef,
		String(Math.floor(now) + TOKEN_SECONDS),
		randomBytes(16).toString('base64url')
	];
	return [...fields, sign(key, fields)].join('.');
}

// What a token says, if it is genuine and names `room`, and has not expired by `now`.
export function readToken(
	key: Uint8Array,
	token: unknown,
	room: unknown,
	now: number
): VoiceToken | TokenRefusal {
	if (typeof token !== 'string' || token.length > 256) return 'malformed';
	const parts = token.split('.');
	if (parts.length !== 7) return 'malformed';
	const [version, named, member, publicRef, expires, nonce, signature] = parts;
	if (
		version !== VERSION ||
		!ROOM.test(named) ||
		!MEMBER.test(member) ||
		!PUBLIC_REF.test(publicRef) ||
		!/^[0-9]{1,12}$/.test(expires) ||
		!NONCE.test(nonce) ||
		!SIGNATURE.test(signature)
	) {
		return 'malformed';
	}
	const expected = Buffer.from(sign(key, parts.slice(0, 6)), 'utf8');
	if (!timingSafeEqual(expected, Buffer.from(signature, 'utf8'))) return 'forged';
	if (named !== room) return 'other-room';
	const until = Number(expires);
	// A token that claims a longer life than any the room server issues is not one of ours.
	if (until <= now || until > now + TOKEN_SECONDS + 5) return 'expired';
	return { room: named, member: Number(member), publicRef, expires: until, nonce };
}

// The tokens already used, each kept until it would have expired anyway.
export class TokenLedger {
	#used = new Map<string, number>();

	// Admit a token once: false if it was used before.
	admit(token: VoiceToken, now: number): boolean {
		for (const [nonce, until] of this.#used) if (until <= now) this.#used.delete(nonce);
		if (this.#used.has(token.nonce)) return false;
		this.#used.set(token.nonce, token.expires);
		return true;
	}

	get size(): number {
		return this.#used.size;
	}
}
