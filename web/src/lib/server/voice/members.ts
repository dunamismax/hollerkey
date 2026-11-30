// Who may be in a room's voice (P1.4), as the room server tells the voice
// service over loopback each time it changes: the room's members, each with
// their member number and public reference; the pairs of them who must never
// hear each other because one blocked the other; and those who may not speak
// until a time, because a moderator or the room's safety rules silenced them.
// The voice service lets nobody else in, takes out at once whoever leaves the
// list, which starts a new epoch of the group, and hears nothing from the
// silenced.
//
// The room server signs each list with the voice key (`voice-members:v1:`), so
// no other process on the host can empty a room or put someone in one. It
// sends a list again, waiting longer each time, until the voice service takes
// it (api/voice.ts), so a restart of either never drops a departure or a kick.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { MAX_PEOPLE } from '../../voice/signalling.ts';
import { MEMBER, PUBLIC_REF, ROOM } from './tokens.ts';

export const MEMBERS_PATH = '/members';
// Fifty members, every pair of them blocked, and every one silenced, fit.
export const MAX_MEMBERS_BYTES = 64 * 1024;
// How far the signature's time may be from the voice service's clock.
const SKEW_MS = 30_000;
const MAX_BLOCKS = (MAX_PEOPLE * (MAX_PEOPLE - 1)) / 2;

export type MemberList = {
	room: string;
	// When the room server made the list, in milliseconds: a list older than
	// one already applied for the room is ignored.
	at: number;
	members: { member: number; publicRef: string }[];
	// Public references of two people, either of whom blocked the other.
	blocks: [string, string][];
	// People who may not speak, each with when that ends, in milliseconds: the
	// voice service refuses their audio until then.
	silenced: [string, number][];
};

const sign = (key: Uint8Array, time: string, body: string) =>
	createHmac('sha256', key).update(`voice-members:v1:${time}:${body}`, 'utf8').digest('hex');

// The headers a list is sent with.
export function signMembers(key: Uint8Array, body: string, now: number): Record<string, string> {
	const time = String(Math.floor(now));
	return { 'x-voice-time': time, 'x-voice-signature': sign(key, time, body) };
}

// The list a request carries, if the room server signed it lately; else null.
export function readMembers(
	key: Uint8Array,
	body: string,
	time: string | undefined,
	signature: string | undefined,
	now: number
): MemberList | null {
	if (body.length > MAX_MEMBERS_BYTES || !time || !/^[0-9]{1,15}$/.test(time)) return null;
	if (!signature || !/^[0-9a-f]{64}$/.test(signature)) return null;
	if (Math.abs(Number(time) - now) > SKEW_MS) return null;
	const expected = Buffer.from(sign(key, time, body), 'utf8');
	if (!timingSafeEqual(expected, Buffer.from(signature, 'utf8'))) return null;
	let list: unknown;
	try {
		list = JSON.parse(body);
	} catch {
		return null;
	}
	return isMemberList(list) ? list : null;
}

const isRef = (value: unknown): value is string =>
	typeof value === 'string' && PUBLIC_REF.test(value);

export function isMemberList(value: unknown): value is MemberList {
	if (typeof value !== 'object' || value === null) return false;
	const { room, at, members, blocks, silenced } = value as Record<string, unknown>;
	return (
		typeof room === 'string' &&
		ROOM.test(room) &&
		Number.isSafeInteger(at) &&
		Array.isArray(members) &&
		members.length <= MAX_PEOPLE &&
		members.every(
			(one) =>
				typeof one === 'object' &&
				one !== null &&
				Number.isInteger(one.member) &&
				MEMBER.test(String(one.member)) &&
				isRef(one.publicRef)
		) &&
		Array.isArray(blocks) &&
		blocks.length <= MAX_BLOCKS &&
		blocks.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isRef)) &&
		Array.isArray(silenced) &&
		silenced.length <= MAX_PEOPLE &&
		silenced.every(
			(one) =>
				Array.isArray(one) && one.length === 2 && isRef(one[0]) && Number.isSafeInteger(one[1])
		)
	);
}
