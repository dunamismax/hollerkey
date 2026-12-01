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
 *
 * The room's **host** (P2.4) is its maker at first. When the host leaves or
 * drops, whoever has been in the room longest becomes host (Q-17), so a
 * meeting never stalls locked or unmoderated; the host may hand the room to
 * another member. The maker takes the host back when they return, unless they
 * handed it on: and the maker of a Persistent Channel, known after a restart
 * by {@link hostKey}, does too.
 *
 * **Moderation (P2.4).** Members raise hands into a queue. The host may lock
 * the room (nobody new gets in; whoever it admitted may come back), turn on
 * the waiting lobby (newcomers knock and wait outside the room and its voice
 * until the host admits or declines them), switch the mode, and kick someone,
 * who is banned from the room for as long as it runs.
 *
 * A Walkie-Talkie channel has a {@link Floor} (P2.3); a member who leaves
 * lets go of it.
 */
import type * as p from '../../protocol-v1.ts';
import { MAX_PEOPLE } from '../../voice/signalling.ts';
import { publicRef } from '../api/auth.ts';
import { RADIO } from '../api/callsigns.ts';
import { Floor } from './floor.ts';
import type { RoomMode } from '../db/schema.ts';
import type { Attached } from '../api/site.ts';
import { createHash, randomBytes, randomInt } from 'node:crypto';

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

/** The most people waiting in a room's lobby at once. */
export const LOBBY_SIZE = 50;

/**
 * What a Persistent Channel keeps to know its maker after a restart: a hash of
 * the room and the maker's guest id, which never leaves their session cookie.
 * The row names nobody; only the maker's own session matches it.
 */
export function hostKey(roomId: string, guestId: string): string {
	return createHash('sha256').update(`room-host:v1:${roomId}:${guestId}`, 'utf8').digest('hex');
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
	/** How a Walkie-Talkie channel shares the air (P2.3); kept for every room, used in that mode alone. */
	floor: p.FloorPolicy;
	/** Newcomers knock and wait for the host (P2.4). */
	lobby: boolean;
	/** A Persistent Channel's {@link hostKey} of its maker; null for an ephemeral room. */
	readonly hostKey: string | null;
}

/** A refused change: the room is as it was. */
export class RoomError extends Error {
	override name = 'RoomError';
	readonly code: 'room_full' | 'room_locked';

	constructor(code: 'room_full' | 'room_locked', message: string) {
		super(message);
		this.code = code;
	}
}

/** Someone knocking: outside the room and its voice until the host lets them in. */
export interface Waiter {
	readonly guestId: string;
	callsign: string;
	readonly sockets: Set<Attached>;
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
	/**
	 * Who takes the host back on returning: the room's maker, until they hand
	 * it on; null for a channel loaded after a restart until its maker comes.
	 */
	maker: string | null = null;
	readonly floor: Floor;
	/** Nobody new gets in. Not kept: a channel that leaves memory opens again. */
	locked = false;
	/** Raised hands, the first raised first. */
	readonly hands: string[] = [];
	/** Who knocked, the first to knock first. */
	readonly waiting = new Map<string, Waiter>();
	/** Kicked: never let in again while the room runs. */
	readonly banned = new Set<string>();
	#host: string | null = null;
	#nextMember = 0;

	constructor(settings: RoomSettings) {
		this.settings = settings;
		this.floor = new Floor(settings.floor);
	}

	/** Whether the room's members share a floor: a Walkie-Talkie channel. */
	get walkie(): boolean {
		return this.settings.mode === 'walkie_talkie';
	}

	/** The host: the maker at first, else whoever was given it, else whoever has been here longest (Q-17). */
	get host(): Member | null {
		return this.#host === null ? null : (this.members.get(this.#host) ?? null);
	}

	/** Whether `guestId` is the maker of this room, known by its session (a channel's {@link hostKey} after a restart). */
	isMaker(guestId: string): boolean {
		if (this.maker === guestId) return true;
		const key = this.settings.hostKey;
		return this.maker === null && key !== null && key === hostKey(this.id, guestId);
	}

	/** The member going by `number`. */
	byNumber(number: number): Member | null {
		for (const member of this.members.values()) if (member.member === number) return member;
		return null;
	}

	/** Keep a host while anyone is here: whoever has been here longest when the host is gone (Q-17). */
	#settleHost(): void {
		if (this.#host !== null && this.members.has(this.#host)) return;
		const next = this.members.keys().next();
		this.#host = next.done ? null : next.value;
	}

	/** Hand the room to another member; false if they are not one, or are host already. */
	transfer(guestId: string): boolean {
		if (!this.members.has(guestId) || this.#host === guestId) return false;
		// The maker who hands the room on does not take it back by returning.
		if (this.maker === this.#host) this.maker = null;
		this.#host = guestId;
		this.version += 1;
		return true;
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
		if (!present && this.members.size >= this.capacity) {
			throw new RoomError(
				'room_full',
				this.settings.direct ? 'This call already has two people.' : 'This room is full.'
			);
		}
		// Someone waiting who gets in (admitted, or the room emptied of a host to knock to)
		// brings every socket they knocked from.
		const knocked = this.waiting.has(guestId) ? this.unwait(guestId) : new Set<Attached>();
		if (present) {
			for (const one of [...knocked, socket]) present.sockets.add(one);
			return false;
		}
		// A restored channel learns its maker when they come back.
		if (this.isMaker(guestId)) this.maker = guestId;
		this.members.set(guestId, {
			guestId,
			member: this.#number(),
			callsign,
			sockets: new Set([socket, ...knocked])
		});
		this.admitted.add(guestId);
		// The maker takes the host back; otherwise the host stays, or the room gets its first.
		if (this.maker === guestId) this.#host = guestId;
		this.#settleHost();
		if (this.settings.direct && this.members.size >= DIRECT_CAPACITY) this.answered = true;
		this.version += 1;
		this.peopleVersion += 1;
		return true;
	}

	/**
	 * One of a guest's sockets knocks: they wait in the lobby. Returns whether
	 * they began waiting (false for another socket of someone waiting).
	 */
	knock(guestId: string, callsign: string, socket: Attached): boolean {
		const present = this.waiting.get(guestId);
		if (present) {
			present.sockets.add(socket);
			return false;
		}
		if (this.waiting.size >= LOBBY_SIZE) {
			throw new RoomError('room_full', 'Too many people are waiting to get in: try again soon.');
		}
		this.waiting.set(guestId, { guestId, callsign, sockets: new Set([socket]) });
		this.version += 1;
		return true;
	}

	/** Take someone out of the lobby, admitted or not; returns their sockets. */
	unwait(guestId: string): Set<Attached> {
		const waiter = this.waiting.get(guestId);
		if (!waiter) return new Set();
		this.waiting.delete(guestId);
		this.version += 1;
		return waiter.sockets;
	}

	/** The waiter going by `ref`. */
	waiterByRef(ref: string): Waiter | null {
		for (const waiter of this.waiting.values())
			if (publicRef(waiter.guestId) === ref) return waiter;
		return null;
	}

	/** Raise a member's hand: the end of the queue. False if it is up already. */
	raise(guestId: string): boolean {
		if (!this.members.has(guestId) || this.hands.includes(guestId)) return false;
		this.hands.push(guestId);
		this.version += 1;
		return true;
	}

	/** Lower a member's hand. False if it was down. */
	lower(guestId: string): boolean {
		const at = this.hands.indexOf(guestId);
		if (at < 0) return false;
		this.hands.splice(at, 1);
		this.version += 1;
		return true;
	}

	setLocked(locked: boolean): boolean {
		if (this.locked === locked) return false;
		this.locked = locked;
		this.version += 1;
		return true;
	}

	setLobby(lobby: boolean): boolean {
		if (this.settings.lobby === lobby) return false;
		this.settings.lobby = lobby;
		this.version += 1;
		return true;
	}

	/** Switch the mode live: a Walkie-Talkie channel that becomes another mode lets go of its floor. */
	setMode(mode: RoomMode): boolean {
		if (this.settings.mode === mode) return false;
		this.floor.clear();
		this.settings.mode = mode;
		this.version += 1;
		return true;
	}

	/** The host removes a member: out with every socket, and banned while the room runs. */
	kick(guestId: string): Set<Attached> {
		this.admitted.delete(guestId);
		this.banned.add(guestId);
		if (this.maker === guestId) this.maker = null;
		return this.leave(guestId);
	}

	/** Take a guest out, every socket of theirs with them; returns those sockets. */
	leave(guestId: string): Set<Attached> {
		const gone = this.members.get(guestId);
		if (!gone) return new Set();
		this.floor.release(guestId);
		this.members.delete(guestId);
		this.lower(guestId);
		this.#settleHost();
		this.version += 1;
		this.peopleVersion += 1;
		return gone.sockets;
	}

	/**
	 * One socket closed. Returns whether its guest left with it, having no
	 * other socket in the room.
	 */
	drop(guestId: string, socket: Attached): boolean {
		const waiter = this.waiting.get(guestId);
		if (waiter?.sockets.delete(socket) && !waiter.sockets.size) this.unwait(guestId);
		const member = this.members.get(guestId);
		if (!member || !member.sockets.delete(socket)) return false;
		// The socket that holds the floor lets go of it as it goes.
		this.floor.dropSocket(socket);
		if (member.sockets.size) return false;
		this.leave(guestId);
		return true;
	}

	/** The guest is gone for good (a burned identity): never let in again by id. */
	forget(guestId: string): Set<Attached> {
		this.admitted.delete(guestId);
		if (this.maker === guestId) this.maker = null;
		const sockets = this.leave(guestId);
		for (const socket of this.unwait(guestId)) sockets.add(socket);
		return sockets;
	}

	rename(guestId: string, callsign: string): boolean {
		const waiter = this.waiting.get(guestId);
		if (waiter && waiter.callsign !== callsign) {
			waiter.callsign = callsign;
			this.version += 1;
		}
		const member = this.members.get(guestId);
		if (!member || member.callsign === callsign) return waiter !== undefined;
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

	/** Every socket waiting in the lobby. */
	waitingSockets(): Attached[] {
		return [...this.waiting.values()].flatMap((waiter) => [...waiter.sockets]);
	}

	/**
	 * The room as its members see it, at `now` (milliseconds since the epoch);
	 * the lobby's list for its host alone (`forHost`).
	 */
	view(now: number, forHost = false): p.RoomState {
		const { id, name, mode, persistent, direct, expiresAt, lobby } = this.settings;
		return {
			id,
			name,
			mode,
			persistent,
			direct,
			status: direct && !this.answered ? 'ringing' : 'open',
			capacity: this.capacity,
			expires_at: expiresAt,
			host: this.host?.member ?? null,
			floor: this.walkie ? this.floor.view(now) : null,
			members: [...this.members.values()].map(({ member, guestId, callsign }) => ({
				member,
				ref: publicRef(guestId),
				callsign
			})),
			locked: this.locked,
			lobby,
			hands: this.hands.flatMap((guestId) => this.members.get(guestId)?.member ?? []),
			waiting: forHost
				? [...this.waiting.values()].map(({ guestId, callsign }) => ({
						ref: publicRef(guestId),
						callsign
					}))
				: []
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
