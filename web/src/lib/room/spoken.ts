// What a screen reader hears of a room (P3.5): who came and went, who has the
// air, hands, the lock, the host and the mode, each change once, from two of
// the room's states in turn. The page reads them out in a polite live region;
// the voice's own sentences (in voice, muted, deafened) are `RoomVoice`'s.
import type * as p from '#lib/protocol-v1.ts';
import { MODE_NAMES } from './words.ts';

type Room = Pick<p.RoomState, 'id' | 'members' | 'host' | 'floor' | 'hands' | 'locked' | 'mode'>;

/**
 * The sentences for what changed from `before` to `after`, as this guest
 * (`me`, their public reference) hears them. Nothing for the room as it first
 * arrives: a person who comes in hears what the page shows, not a list.
 */
export function spokenEvents(before: Room | null, after: Room, me: string): string[] {
	if (!before || before.id !== after.id) return [];
	const said: string[] = [];
	const name = (room: Room, member: number | null): string | null => {
		if (member === null) return null;
		const found = room.members.find((one) => one.member === member);
		return found ? (found.ref === me ? 'You' : found.callsign) : null;
	};
	const was = new Map(before.members.map((one) => [one.member, one]));
	const now = new Map(after.members.map((one) => [one.member, one]));
	for (const [member, one] of now) {
		if (!was.has(member) && one.ref !== me) said.push(`${one.callsign} joined.`);
	}
	for (const [member, one] of was) {
		if (!now.has(member) && one.ref !== me) said.push(`${one.callsign} left.`);
	}

	const holderBefore = before.floor?.holder ?? null;
	const holderAfter = after.floor?.holder ?? null;
	if (holderAfter !== holderBefore) {
		const who = name(after, holderAfter);
		if (who === 'You') said.push('You are on the air.');
		else if (who) said.push(`${who} is on the air.`);
		else if (holderBefore !== null) said.push('The channel is clear.');
	}

	for (const member of after.hands) {
		if (before.hands.includes(member)) continue;
		const who = name(after, member);
		if (who === 'You') said.push('Your hand is raised.');
		else if (who) said.push(`${who} raised a hand.`);
	}
	for (const member of before.hands) {
		if (after.hands.includes(member)) continue;
		// A hand that left with its member is said in their leaving.
		if (!now.has(member)) continue;
		if (now.get(member)?.ref === me) said.push('Your hand is lowered.');
	}

	if (after.host !== before.host && after.host !== null) {
		const who = name(after, after.host);
		if (who === 'You') said.push('You are the host now.');
		else if (who) said.push(`${who} is the host now.`);
	}
	if (after.locked !== before.locked) {
		said.push(after.locked ? 'The room is locked.' : 'The room is open again.');
	}
	if (after.mode !== before.mode) {
		const kind = after.mode === 'walkie_talkie' ? 'Walkie-Talkie channel' : MODE_NAMES[after.mode];
		said.push(`The room is a ${kind} now.`);
	}
	return said;
}

/** How long one person's speaking is not said again, in milliseconds. */
export const SPEAKER_QUIET_MS = 15_000;

/**
 * Who started speaking, in a Call, a Meeting or an Open PTT channel, where the
 * floor names nobody: each person at most once in `SPEAKER_QUIET_MS`, so a
 * conversation is not read out word by word.
 */
export class Speakers {
	#speaking = new Set<string>();
	#said = new Map<string, number>();

	/** The sentence for who began speaking since the last call, or null. */
	next(speaking: readonly { ref: string; callsign: string }[], now: number): string | null {
		const started = speaking.filter((one) => !this.#speaking.has(one.ref));
		this.#speaking = new Set(speaking.map((one) => one.ref));
		const fresh = started.filter(
			(one) => now - (this.#said.get(one.ref) ?? -Infinity) >= SPEAKER_QUIET_MS
		);
		for (const one of fresh) this.#said.set(one.ref, now);
		if (fresh.length === 0) return null;
		const names = fresh.map((one) => one.callsign);
		return names.length === 1
			? `${names[0]} is speaking.`
			: `${names.slice(0, -1).join(', ')} and ${names.at(-1)} are speaking.`;
	}

	/** Out of voice: nobody is heard, and anyone is said afresh. */
	reset(): void {
		this.#speaking.clear();
		this.#said.clear();
	}
}

/** The safety sentences, as the room's encryption changes. */
export const SAFETY_WORDS = {
	strangers:
		'Someone in this room’s encryption is not in the room. Your microphone is held. Check the safety code aloud.',
	clear: 'Everyone in the encryption is in the room again.',
	changed: 'The safety code changed: someone joined or left the encryption.'
} as const;
