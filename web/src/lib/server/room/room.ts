/**
 * One room's state (P2.1): who is in it, through which sockets, and who it
 * has let in before. It does no I/O and keeps no time of its own:
 * `runner.ts` applies every change to it one at a time, and `rooms.ts` decides
 * when a room is made, loaded, emptied and closed.
 *
 * A guest is a member while at least one of their sockets is in the room, so
 * a second tab joins as the same person. Each member has a number in the
 * room's voice, kept while they stay; numbers are not given again while the
 * room runs, so the voice service never mistakes a newcomer for someone who
 * left, until all 1,000 have been used.
 *
 * `admitted` holds the guests the room let in: its maker, and whoever joined
 * through an invite. They may join again by the room's id while it runs, as
 * after a reload; anyone else needs an invite.
 */
import type * as p from '../../protocol-v1.ts';
import { MAX_PEOPLE } from '../../voice/signalling.ts';
import { publicRef } from '../api/auth.ts';
import { RADIO } from '../api/callsigns.ts';
import type { RoomMode } from '../db/schema.ts';
import type { Attached } from '../api/site.ts';
import { randomBytes, randomInt } from 'node:crypto';

/** The most people in a room (Q-5). */
export const ROOM_CAPACITY = MAX_PEOPLE;
/** Drop a Line is a call between two people. */
export const DIRECT_CAPACITY = 2;
/** Voice member numbers are 0 to 999 (`voice/tokens.ts`). */
export const MEMBER_NUMBERS = 1000;

/** A new room id: `r_` and 96 random bits in base64url. */
export function newRoomId(): string {
	return 'r_' + randomBytes(12).toString('base64url');
}

/** Whether `text` has the shape of a room id. */
export function isRoomId(text: string): boolean {
	return /^r_[A-Za-z0-9_-]{16}$/.test(text);
}

/** A name such as `Channel Kilo 27`. Rooms carry no name a person typed (D-1). */
export function roomName(): string {
	return `Channel ${RADIO[randomInt(RADIO.length)]} ${10 + randomInt(90)}`;
}

/** What a room is, as it is made, stored and restored. */
export interface RoomSettings {
	readonly id: string;
	readonly name: string;
	mode: RoomMode;
	readonly persistent: boolean;
	readonly direct: boolean;
	/** When an unused Persistent Channel is removed (seconds since the epoch); null for an ephemeral room. */
	expiresAt: number | null;
}

/** A refused change: the room is as it was. */
export class RoomError extends Error {
	override name = 'RoomError';
	readonly code: 'room_full';

	constructor(code: 'room_full', message: string) {
		super(message);
		this.code = code;
	}
}

/** One person in the room. */
export interface Member {
	readonly guestId: string;
	readonly member: number;
	callsign: string;
	/** Their sockets in the room. */
	readonly sockets: Set<Attached>;
}

export class Room {
	readonly settings: RoomSettings;
	/** Members in the order they joined. */
	readonly members = new Map<string, Member>();
	readonly admitted = new Set<string>();
	/** A Drop a Line call has been answered: a second person joined. */
	answered = false;
	/** Grows with every change members can see, so a runner knows when to tell them. */
	version = 0;
	/** Grows when the people in the room's voice change. */
	peopleVersion = 0;
	#nextMember = 0;

	constructor(settings: RoomSettings) {
		this.settings = settings;
	}

	get id(): string {
		return this.settings.id;
	}

	get capacity(): number {
		return this.settings.direct ? DIRECT_CAPACITY : ROOM_CAPACITY;
	}

	get empty(): boolean {
		return this.members.size === 0;
	}

	/**
	 * Put one of a guest's sockets in the room. The guest becomes a member if
	 * they were not one; returns whether they did.
	 */
	join(guestId: string, callsign: string, socket: Attached): boolean {
		const present = this.members.get(guestId);
		if (present) {
			present.sockets.add(socket);
			return false;
		}
		if (this.members.size >= this.capacity) {
			throw new RoomError(
				'room_full',
				this.settings.direct ? 'This call already has two people.' : 'This room is full.'
			);
		}
		this.members.set(guestId, {
			guestId,
			member: this.#number(),
			callsign,
			sockets: new Set([socket])
		});
		this.admitted.add(guestId);
		if (this.settings.direct && this.members.size >= DIRECT_CAPACITY) this.answered = true;
		this.version += 1;
		this.peopleVersion += 1;
		return true;
	}

	/** Take a guest out, every socket of theirs with them; returns those sockets. */
	leave(guestId: string): Set<Attached> {
		const gone = this.members.get(guestId);
		if (!gone) return new Set();
		this.members.delete(guestId);
		this.version += 1;
		this.peopleVersion += 1;
		return gone.sockets;
	}

	/**
	 * One socket closed. Returns whether its guest left with it, having no
	 * other socket in the room.
	 */
	drop(guestId: string, socket: Attached): boolean {
		const member = this.members.get(guestId);
		if (!member || !member.sockets.delete(socket)) return false;
		if (member.sockets.size) return false;
		this.leave(guestId);
		return true;
	}

	/** The guest is gone for good (a burned identity): never let in again by id. */
	forget(guestId: string): Set<Attached> {
		this.admitted.delete(guestId);
		return this.leave(guestId);
	}

	rename(guestId: string, callsign: string): boolean {
		const member = this.members.get(guestId);
		if (!member || member.callsign === callsign) return false;
		member.callsign = callsign;
		this.version += 1;
		return true;
	}

	/** Every socket in the room. */
	sockets(): Attached[] {
		return [...this.members.values()].flatMap((member) => [...member.sockets]);
	}

	/** The people in the room's voice, for the voice service. */
	people(): { member: number; guestId: string }[] {
		return [...this.members.values()].map(({ member, guestId }) => ({ member, guestId }));
	}

	view(): p.RoomState {
		const { id, name, mode, persistent, direct, expiresAt } = this.settings;
		return {
			id,
			name,
			mode,
			persistent,
			direct,
			status: direct && !this.answered ? 'ringing' : 'open',
			capacity: this.capacity,
			expires_at: expiresAt,
			members: [...this.members.values()].map(({ member, guestId, callsign }) => ({
				member,
				ref: publicRef(guestId),
				callsign
			}))
		};
	}

	/** The next member number nobody in the room holds. */
	#number(): number {
		const taken = new Set([...this.members.values()].map((one) => one.member));
		for (let tries = 0; tries < MEMBER_NUMBERS; tries += 1) {
			const number = this.#nextMember;
			this.#nextMember = (this.#nextMember + 1) % MEMBER_NUMBERS;
			if (!taken.has(number)) return number;
		}
		throw new Error('every member number is taken');
	}
}
