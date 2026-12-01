/**
 * The room server's own rate limits (P0.3), one of four layers with the voice
 * service, Caddy and nftables (AGENTS.md, section 11).
 *
 * {@link RateLimiter} is a token bucket per key, and {@link Limits} holds the
 * limits: unsafe HTTP requests per guest (or per network without a session),
 * new guests per network, new rooms and invites per guest, spoken codes tried
 * per guest and per network (P2.2), voice reports per guest (P2.5a), messages
 * per socket and sockets per guest.
 * Keys that
 * stand for a network are keyed hashes (`networkTag`), never an address.
 */

/** Seconds on a monotonic clock. */
export type Clock = () => number;

export const monotonic: Clock = () => performance.now() / 1000;

/** Token buckets: each key may spend `burst` at once, refilled at `rate` per second. */
export class RateLimiter {
	readonly rate: number;
	readonly burst: number;
	readonly clock: Clock;
	private buckets = new Map<string, [tokens: number, then: number]>();
	private nextPrune: number;

	constructor(rate: number, burst: number, clock: Clock = monotonic) {
		if (!(rate > 0) || !(burst >= 1)) {
			throw new Error('a rate limit needs a positive rate and a burst of at least 1');
		}
		this.rate = rate;
		this.burst = burst;
		this.clock = clock;
		this.nextPrune = clock() + 60;
	}

	/** Spend `cost` from `key`'s bucket if it holds that much. */
	allow(key: string, cost = 1): boolean {
		const now = this.clock();
		const [held, then] = this.buckets.get(key) ?? [this.burst, now];
		let tokens = Math.min(this.burst, held + (now - then) * this.rate);
		const allowed = tokens >= cost;
		if (allowed) tokens -= cost;
		this.buckets.set(key, [tokens, now]);
		if (now >= this.nextPrune) this.prune(now);
		return allowed;
	}

	/** Seconds until `key` may spend one token. */
	retryAfter(key: string): number {
		const [held, then] = this.buckets.get(key) ?? [this.burst, this.clock()];
		const tokens = Math.min(this.burst, held + (this.clock() - then) * this.rate);
		return Math.max(0, (1 - tokens) / this.rate);
	}

	/** How many keys hold a bucket that is not full again. */
	get size(): number {
		return this.buckets.size;
	}

	private prune(now: number): void {
		// A bucket that would be full again is the same as no bucket.
		const full = this.burst / this.rate;
		for (const [key, [, then]] of this.buckets) {
			if (now - then >= full) this.buckets.delete(key);
		}
		this.nextPrune = now + 60;
	}
}

/** The room server's rate limits. Rates are per second. */
export interface Limits {
	/** Unsafe HTTP requests per guest, or per network without a session. */
	httpRate: number;
	httpBurst: number;
	/** Guests made (`POST /api/session` without a session) per network. */
	newGuestRate: number;
	newGuestBurst: number;
	/** Rooms made per guest (`POST /api/rooms`, `POST /api/rooms/quick`). */
	newRoomRate: number;
	newRoomBurst: number;
	/** Invites made per guest (`POST /api/rooms/{id}/invites`, and rotations). */
	newInviteRate: number;
	newInviteBurst: number;
	/** Joins tried with a spoken code, per guest and per network: a spoken code is short. */
	spokenRate: number;
	spokenBurst: number;
	spokenNetworkRate: number;
	spokenNetworkBurst: number;
	/** Voice reports per guest (`POST /api/reports`). */
	reportRate: number;
	reportBurst: number;
	/** Messages per socket after the hello. */
	socketRate: number;
	socketBurst: number;
	/** Refused messages in a row before the socket is closed. */
	socketStrikes: number;
	/** Sockets one guest may hold open at once: a few tabs and devices. */
	socketsPerGuest: number;
	clock: Clock;
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
	httpRate: 2,
	httpBurst: 60,
	// Several guests can share a network, as a household or an office does.
	newGuestRate: 0.5,
	newGuestBurst: 30,
	// A few rooms at once, then one every half minute.
	newRoomRate: 1 / 30,
	newRoomBurst: 10,
	newInviteRate: 1 / 10,
	newInviteBurst: 20,
	// About 39 bits a code: ten tries, then one a minute; a network that many
	// guests share gets a few more.
	spokenRate: 1 / 60,
	spokenBurst: 10,
	spokenNetworkRate: 1 / 20,
	spokenNetworkBurst: 30,
	reportRate: 1 / 60,
	reportBurst: 5,
	socketRate: 10,
	socketBurst: 60,
	socketStrikes: 50,
	socketsPerGuest: 8,
	clock: monotonic
});

/** No limits, for tests that send requests faster than people could. */
export const UNLIMITED: Readonly<Limits> = Object.freeze({
	...DEFAULT_LIMITS,
	httpRate: 1e9,
	httpBurst: 1e9,
	newGuestRate: 1e9,
	newGuestBurst: 1e9,
	newRoomRate: 1e9,
	newRoomBurst: 1e9,
	newInviteRate: 1e9,
	newInviteBurst: 1e9,
	spokenRate: 1e9,
	spokenBurst: 1e9,
	spokenNetworkRate: 1e9,
	spokenNetworkBurst: 1e9,
	reportRate: 1e9,
	reportBurst: 1e9,
	socketRate: 1e9,
	socketBurst: 1e9,
	socketsPerGuest: 1e9
});

/** One {@link RateLimiter} per limit in {@link Limits}. */
export class Limiters {
	readonly limits: Readonly<Limits>;
	readonly http: RateLimiter;
	readonly newGuest: RateLimiter;
	readonly newRoom: RateLimiter;
	readonly newInvite: RateLimiter;
	readonly spoken: RateLimiter;
	readonly spokenNetwork: RateLimiter;
	readonly report: RateLimiter;

	constructor(limits: Readonly<Limits> = DEFAULT_LIMITS) {
		this.limits = limits;
		this.http = new RateLimiter(limits.httpRate, limits.httpBurst, limits.clock);
		this.newGuest = new RateLimiter(limits.newGuestRate, limits.newGuestBurst, limits.clock);
		this.newRoom = new RateLimiter(limits.newRoomRate, limits.newRoomBurst, limits.clock);
		this.newInvite = new RateLimiter(limits.newInviteRate, limits.newInviteBurst, limits.clock);
		this.spoken = new RateLimiter(limits.spokenRate, limits.spokenBurst, limits.clock);
		this.report = new RateLimiter(limits.reportRate, limits.reportBurst, limits.clock);
		this.spokenNetwork = new RateLimiter(
			limits.spokenNetworkRate,
			limits.spokenNetworkBurst,
			limits.clock
		);
	}

	/** A bucket for one socket. */
	socket(): RateLimiter {
		return new RateLimiter(this.limits.socketRate, this.limits.socketBurst, this.limits.clock);
	}
}
