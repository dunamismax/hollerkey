// The Room Secret (docs/voice.md): an optional key that people share outside
// HollerKey, in the `#k=` fragment of an invite link or as a passphrase read
// aloud, and that the server never sees. It becomes an RFC 9420 External PSK
// (section 8.4) carried in every commit of the room's MLS group, so its
// secret goes into the key schedule of every epoch a newcomer or a member
// starts. Whoever lacks it, the voice service included, cannot make a commit
// the members will apply, and so never holds an epoch's keys or its safety code.
//
//   - A link secret is at least 128 random bits, base64url, after `#k=` in the
//     URL fragment. Browsers never send a fragment, and this file is the only
//     code that reads it.
//   - A passphrase is stretched first, as the safety code is (voice-code.ts):
//     60 chained rounds of 10,000 PBKDF2-SHA256 iterations, salted with the
//     room, so frames keep flowing while it runs and each guess costs an
//     attacker what it costs a joiner.
//   - Either way, HKDF-SHA256 binds the result to the room: the PSK's id is
//     `hollerkey-room-psk-v1:<room>`, its secret 32 bytes.
//
// The id is public: it names the room, which the service knows anyway, and
// nothing about the secret, so nobody can test guesses against it. Only a
// member of the group can tell a right secret from a wrong one.
//
// Nothing here imports `#lib`, so Node, the page and workers load it as it is.
import words from './voice-words.json' with { type: 'json' };

export const PSK_ID_PREFIX = 'hollerkey-room-psk-v1:';
export const PSK_BYTES = 32;
// The fewest and most bytes a link secret may have, and how many a new one has:
// 128 bits, the strength of the room's cipher suite, in 22 characters.
export const FRAGMENT_MIN_BYTES = 16;
export const FRAGMENT_MAX_BYTES = 64;
export const FRAGMENT_NEW_BYTES = 16;
// A passphrase, once normalized, has at least this many characters.
export const PASSPHRASE_MIN_CHARS = 12;
// A made-up passphrase is this many words of the 2,048-word list: 66 bits.
export const PASSPHRASE_WORDS = 6;
export const PASSPHRASE_ROUNDS = 60;
export const PASSPHRASE_ITERATIONS_A_ROUND = 10_000;

const text = new TextEncoder();
const LINK_SALT = text.encode('HollerKey room secret link 1');
const PASSPHRASE_SALT = text.encode('HollerKey room secret passphrase 1');
const STRETCH_SALT = 'HollerKey room passphrase 1:';
const ROOM = /^[\x21-\x7e]{1,128}$/u;

// What a room's members hold: the PSK's id, the same for everyone in the
// room, and its secret, which never leaves the client.
export type RoomPsk = { id: Uint8Array<ArrayBuffer>; secret: Uint8Array<ArrayBuffer> };

export const pskIdOf = (room: string): Uint8Array<ArrayBuffer> => {
	if (!ROOM.test(room)) throw new Error('not a room id');
	return text.encode(PSK_ID_PREFIX + room);
};

const BASE64URL = /^[A-Za-z0-9_-]*$/u;

export function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
	// Unpadded base64url only, and no length a whole number of bytes cannot have.
	if (!BASE64URL.test(value) || value.length % 4 === 1) return null;
	const binary = atob(value.replace(/-/gu, '+').replace(/_/gu, '/'));
	const bytes = new Uint8Array(binary.length);
	for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
	// One spelling a value: the bits past the last byte must be zero.
	return toBase64Url(bytes) === value ? bytes : null;
}

export type Fragment =
	// The fragment has no `k=`.
	| { kind: 'none' }
	| { kind: 'secret'; secret: Uint8Array<ArrayBuffer> }
	// It has one, and it is not a link secret: too short, too long, or not base64url.
	| { kind: 'invalid' };

// The link secret in a URL fragment (`location.hash`), with or without its `#`.
// Other `name=value` parts, joined by `&`, are left alone.
export function readFragment(hash: string): Fragment {
	const parts = hash.replace(/^#/u, '').split('&');
	const found = parts.filter((part) => part.startsWith('k='));
	if (found.length === 0) return { kind: 'none' };
	if (found.length > 1) return { kind: 'invalid' };
	const secret = fromBase64Url(found[0].slice(2));
	if (!secret || secret.length < FRAGMENT_MIN_BYTES || secret.length > FRAGMENT_MAX_BYTES) {
		return { kind: 'invalid' };
	}
	return { kind: 'secret', secret };
}

// A new link secret, and the fragment that carries it.
export function newLinkSecret(): Uint8Array<ArrayBuffer> {
	return crypto.getRandomValues(new Uint8Array(FRAGMENT_NEW_BYTES));
}

export const fragmentOf = (secret: Uint8Array): string => `#k=${toBase64Url(secret)}`;

// A passphrase as people say it: case, spacing, punctuation and Unicode form
// make no difference. "Correct horse, battery staple!" is "correct horse battery staple".
export const normalizePassphrase = (phrase: string): string =>
	phrase
		.normalize('NFKC')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

// Six words from the safety code's list, drawn without bias (2,048 is 2^11).
export function newPassphrase(): string {
	const drawn = crypto.getRandomValues(new Uint16Array(PASSPHRASE_WORDS));
	return Array.from(drawn, (value) => words[value & 2047]).join(' ');
}

async function hkdf(
	ikm: Uint8Array<ArrayBuffer>,
	salt: Uint8Array<ArrayBuffer>,
	info: Uint8Array<ArrayBuffer>
) {
	const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
	return new Uint8Array(
		await crypto.subtle.deriveBits(
			{ name: 'HKDF', hash: 'SHA-256', salt, info },
			key,
			PSK_BYTES * 8
		)
	);
}

// A room's PSK from a link secret.
export async function pskFromLink(room: string, secret: Uint8Array): Promise<RoomPsk> {
	if (secret.length < FRAGMENT_MIN_BYTES || secret.length > FRAGMENT_MAX_BYTES) {
		throw new Error('a link secret has 16 to 64 bytes');
	}
	const id = pskIdOf(room);
	return { id, secret: await hkdf(new Uint8Array(secret), LINK_SALT, id) };
}

// A room's PSK from a passphrase, stretched in rounds short enough that audio
// frames go between them (see voice-code.ts for why one long call will not do).
export async function pskFromPassphrase(room: string, phrase: string): Promise<RoomPsk> {
	const id = pskIdOf(room);
	const normalized = normalizePassphrase(phrase);
	if ([...normalized].length < PASSPHRASE_MIN_CHARS) throw new Error('the passphrase is too short');
	const salt = text.encode(STRETCH_SALT + room);
	let stretched = text.encode(normalized);
	for (let round = 0; round < PASSPHRASE_ROUNDS; round++) {
		const key = await crypto.subtle.importKey('raw', stretched, 'PBKDF2', false, ['deriveBits']);
		const next = new Uint8Array(
			await crypto.subtle.deriveBits(
				{ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PASSPHRASE_ITERATIONS_A_ROUND },
				key,
				256
			)
		);
		stretched.fill(0);
		stretched = next;
	}
	const secret = await hkdf(stretched, PASSPHRASE_SALT, id);
	stretched.fill(0);
	return { id, secret };
}
