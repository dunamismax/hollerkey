/**
 * Guest identity (P0.3, D-3).
 *
 * A guest is identified by a session cookie, `hk_session`: the guest id and
 * the time it was issued, signed with the server's secret (HMAC-SHA256). No
 * sessions are stored, sessions survive restarts, and a session older than
 * {@link SESSION_SECONDS} is refused. There is no account behind it: no email,
 * phone number or password, and burning the identity (`DELETE /api/guest`)
 * removes the guest the cookie names.
 *
 * Other people never see a guest's id. They see {@link publicRef}, a hash of
 * it, which is also what the voice service knows a member by.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isLoopbackAddress } from '../network.ts';

const PREFIX = 'g_';
export const COOKIE_NAME = 'hk_session';
/** How long a session lasts after it was last issued. Each visit renews it. */
export const SESSION_SECONDS = 180 * 24 * 3600;
/** A session older than this is issued again when the guest visits. */
export const RENEW_AFTER_SECONDS = 24 * 3600;
const SESSION_VERSION = 's1';

/** The secret as bytes: `HOLLERKEY_SECRET`, or the secret file's text without surrounding whitespace. */
export type Secret = Uint8Array;

export function newGuestId(): string {
	return PREFIX + randomBytes(12).toString('base64url');
}

/** Whether `text` has the shape of a guest id. */
export function isGuestId(text: string): boolean {
	return /^g_[A-Za-z0-9_-]{16}$/.test(text);
}

/** Constant-time string equality; strings of different lengths are simply unequal. */
export function sameText(a: string, b: string): boolean {
	const left = Buffer.from(a, 'utf8');
	const right = Buffer.from(b, 'utf8');
	return left.length === right.length && timingSafeEqual(left, right);
}

function sessionSignature(secret: Secret, guestId: string, issued: number): string {
	// The version and purpose are signed too, so nothing else the secret signs can pass as a session.
	return createHmac('sha256', secret)
		.update(`session:${SESSION_VERSION}:${guestId}:${issued}`, 'utf8')
		.digest('hex');
}

/** The session cookie value for `guestId`, issued at `now` (seconds since the epoch). */
export function issueSession(secret: Secret, guestId: string, now: number): string {
	const issued = Math.floor(now);
	return `${SESSION_VERSION}.${guestId}.${issued}.${sessionSignature(secret, guestId, issued)}`;
}

export interface Session {
	guestId: string;
	/** When the cookie was issued, in whole seconds since the epoch. */
	issued: number;
}

/** The guest id and issue time of a genuine, unexpired session, else null. */
export function readSession(secret: Secret, value: unknown, now: number): Session | null {
	if (typeof value !== 'string' || value.length > 200) return null;
	const parts = value.split('.');
	if (parts.length !== 4 || parts[0] !== SESSION_VERSION || !isGuestId(parts[1])) return null;
	const [, guestId, issuedText, signature] = parts;
	if (!/^[0-9]{1,12}$/.test(issuedText)) return null;
	const issued = Number(issuedText);
	if (!sameText(signature, sessionSignature(secret, guestId, issued))) return null;
	if (issued > now + 300 || now - issued > SESSION_SECONDS) return null;
	return { guestId, issued };
}

/** The name other people and the voice service know a guest by: a hash of the id, which it does not reveal. */
export function publicRef(guestId: string): string {
	return createHash('sha256').update(`ref:${guestId}`, 'utf8').digest('hex').slice(0, 16);
}

function hostName(netloc: string): string {
	const host = netloc.slice(netloc.lastIndexOf('@') + 1);
	if (host.startsWith('[')) {
		const end = host.indexOf(']');
		return end === -1 ? host : host.slice(1, end);
	}
	return host.split(':').length === 2 ? host.slice(0, host.lastIndexOf(':')) : host;
}

/** Whether a `host[:port]` names this machine. */
export function isLoopback(netloc: string): boolean {
	const host = hostName(netloc).toLowerCase();
	if (host === 'localhost' || host.endsWith('.localhost')) return true;
	return isLoopbackAddress(host);
}

/**
 * Whether a request from `origin` may use the session of a request to `host`.
 *
 * Browsers send `Origin` with every WebSocket handshake and every
 * cross-origin or unsafe request, so a page on another site always shows
 * itself. A request without one comes from a non-browser client, such as the
 * iPhone and iPad app, which cannot ride on a visitor's cookie. Same host is
 * allowed, as is a loopback page calling a loopback server (the Vite dev
 * proxy), and any origin in `allowed`. An opaque origin (`null`) never is.
 */
export function originAllowed(
	origin: string | null | undefined,
	host: string | null | undefined,
	allowed: ReadonlySet<string> = new Set()
): boolean {
	if (origin === null || origin === undefined) return true;
	if (allowed.has(origin)) return true;
	if (!origin.includes('://') || !host) return false;
	const netloc = origin.slice(origin.indexOf('://') + 3).replace(/\/+$/, '');
	if (netloc.toLowerCase() === host.toLowerCase()) return true;
	return isLoopback(netloc) && isLoopback(host);
}
