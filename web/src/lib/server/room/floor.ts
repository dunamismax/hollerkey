/**
 * A Walkie-Talkie channel's floor (P2.3): who may transmit.
 *
 * With **Single-Speaker Floor Control** (`single`, the default for a new
 * channel, Q-18) one member at a time holds the floor. A member who presses
 * their key claims it: the claim is granted when nobody holds it, and refused
 * as busy when someone else does. The holder keeps it until they release it,
 * leave, or their claiming socket closes (a reload, a lost network, a missed
 * pong), and never past the channel's transmission timer (15, 30, 60 or 120
 * seconds; 60 by default): the server takes it back then, so a stuck key or a
 * dropped connection never locks a channel. The room's host may break in,
 * taking the floor from whoever holds it.
 *
 * With **Open PTT** (`open`) nobody holds the floor: every claim is granted
 * and anyone keys up at once, up to the voice service's speaker cap (Q-15).
 *
 * This class does no I/O and keeps no timer: `rooms.ts` applies every change
 * through the room's runner, and arms the timer for the holder's turn.
 */
import type * as p from '../../protocol-v1.ts';
import type { Attached } from '../api/site.ts';

/** The transmission timers a channel may choose, in seconds. */
export const FLOOR_SECONDS = [15, 30, 60, 120] as const;
export type FloorSeconds = (typeof FLOOR_SECONDS)[number];
export const FLOOR_CONTROLS = ['single', 'open'] as const;

/** A new channel's floor (Q-18): one speaker at a time, for at most 60 seconds. */
export const DEFAULT_FLOOR: Readonly<p.FloorPolicy> = { control: 'single', seconds: 60 };

/** What a timer that is not one of {@link FLOOR_SECONDS} is told. */
export const FLOOR_SECONDS_RULE = 'must be 15, 30, 60 or 120';

export const isFloorSeconds = (seconds: number): seconds is FloorSeconds =>
	(FLOOR_SECONDS as readonly number[]).includes(seconds);

/** A policy read from anywhere (a request, a stored row), or the default when it is not one. */
export function floorPolicyOf(value: unknown): p.FloorPolicy {
	if (typeof value !== 'object' || value === null) return { ...DEFAULT_FLOOR };
	const { control, seconds } = value as Record<string, unknown>;
	if (!FLOOR_CONTROLS.includes(control as p.FloorControl)) return { ...DEFAULT_FLOOR };
	if (typeof seconds !== 'number' || !isFloorSeconds(seconds)) return { ...DEFAULT_FLOOR };
	return { control: control as p.FloorControl, seconds };
}

/** Who holds the floor. */
export interface Holder {
	readonly guestId: string;
	readonly member: number;
	/** The socket that claimed it: the floor goes when it closes. */
	readonly socket: Attached;
	/** When the turn began and when it ends, in milliseconds since the epoch. */
	readonly since: number;
	readonly until: number;
	/** Tells one turn from the next, so a late timer ends only its own. */
	readonly turn: number;
}

/** The answer to a claim. */
export type Claim = { granted: true; holder: Holder | null } | { granted: false; holder: Holder };

export class Floor {
	policy: p.FloorPolicy;
	holder: Holder | null = null;
	/** Grows with every change members can see. */
	version = 0;
	#turns = 0;

	constructor(policy: p.FloorPolicy = DEFAULT_FLOOR) {
		this.policy = { ...policy };
	}

	/**
	 * A member pressed their key. Granted at once with Open PTT, or when
	 * nobody else holds the floor; a holder who claims again keeps their turn,
	 * and its time.
	 */
	claim(guestId: string, member: number, socket: Attached, now: number): Claim {
		if (this.policy.control === 'open') return { granted: true, holder: null };
		const holder = this.holder;
		if (holder && holder.guestId !== guestId) return { granted: false, holder };
		if (holder) return { granted: true, holder };
		return { granted: true, holder: this.#give(guestId, member, socket, now) };
	}

	/** The host takes the floor, from whoever holds it. Returns who lost it. */
	breakIn(
		guestId: string,
		member: number,
		socket: Attached,
		now: number
	): { holder: Holder | null; lost: Holder | null } {
		if (this.policy.control === 'open') return { holder: null, lost: null };
		const lost = this.holder && this.holder.guestId !== guestId ? this.holder : null;
		if (this.holder && !lost) return { holder: this.holder, lost: null };
		return { holder: this.#give(guestId, member, socket, now), lost };
	}

	/** The guest let go, or is gone: whether they held the floor. */
	release(guestId: string): boolean {
		if (this.holder?.guestId !== guestId) return false;
		this.#free();
		return true;
	}

	/** The room left Walkie-Talkie mode: nobody holds the floor (P2.4). */
	clear(): boolean {
		if (!this.holder) return false;
		this.#free();
		return true;
	}

	/** A socket closed: whether it held the floor. */
	dropSocket(socket: Attached): boolean {
		if (this.holder?.socket !== socket) return false;
		this.#free();
		return true;
	}

	/** A turn's time is up: its holder loses the floor, if it is still theirs. */
	expire(turn: number): Holder | null {
		const holder = this.holder;
		if (!holder || holder.turn !== turn) return null;
		this.#free();
		return holder;
	}

	/**
	 * The host changed the channel's floor. Switching to Open PTT frees the
	 * floor; a new timer applies from the next turn.
	 */
	setPolicy(policy: p.FloorPolicy): boolean {
		if (policy.control === this.policy.control && policy.seconds === this.policy.seconds) {
			return false;
		}
		this.policy = { ...policy };
		if (policy.control === 'open') this.holder = null;
		this.version += 1;
		return true;
	}

	view(now: number): p.FloorState {
		const holder = this.holder;
		return {
			control: this.policy.control,
			seconds: this.policy.seconds,
			holder: holder?.member ?? null,
			left_ms: holder ? Math.max(0, Math.round(holder.until - now)) : null
		};
	}

	#give(guestId: string, member: number, socket: Attached, now: number): Holder {
		this.#turns += 1;
		this.holder = {
			guestId,
			member,
			socket,
			since: now,
			until: now + this.policy.seconds * 1000,
			turn: this.#turns
		};
		this.version += 1;
		return this.holder;
	}

	#free(): void {
		this.holder = null;
		this.version += 1;
	}
}
