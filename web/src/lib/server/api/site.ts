/**
 * The site's guests, limits and open sockets, shared by the HTTP API and the
 * socket server (P0.3). The room server (P2.1) watches it, so a rename or a
 * burned identity reaches every room the guest is in.
 *
 * With a database guests are in PostgreSQL through Drizzle; without one they
 * live in memory for as long as the process.
 */
import { DatabaseSafety, MemorySafety, type SafetyStore } from './safety.ts';
import type * as p from '../../protocol-v1.ts';
import type { Database } from '../db/pool.ts';
import { wallClock } from '../db/time.ts';
import { networkTag } from '../network.ts';
import { publicRef, readSession, SESSION_SECONDS, type Secret } from './auth.ts';
import { cleanCallsign, randomCallsign } from './callsigns.ts';
import { ClientCounts } from './clients.ts';
import { DatabaseGuests, MemoryGuests, type GuestRecord, type GuestStore } from './guests.ts';
import { DEFAULT_LIMITS, Limiters, type Limits } from './limits.ts';

/** Close code for a socket whose guest burned their identity: the session has ended. */
export const CLOSE_SESSION_ENDED = 4401;
export const BURNED_MESSAGE = 'This identity was burned. Reload the page to start a new one.';

/**
 * A guest last seen this long ago holds a session that has expired, so nothing
 * can open as them again: their row is removed. A day past the lifetime of a
 * session, since a cookie is issued no later than the guest was last seen.
 */
export const FORGET_AFTER_SECONDS = SESSION_SECONDS + 24 * 3600;

/** One open socket of a guest, as the site reaches it. */
export interface Attached {
	send(message: p.ServerMessage): void;
	/** Say why, and close the socket. */
	end(message: p.ErrorMessage, code: number): void;
}

/** What else must hear of a guest's change: the room server. */
export interface SiteWatcher {
	renamed?(guestId: string, callsign: string): Promise<void>;
	/** The guest burned their identity: let go of them everywhere, before their sockets close. */
	burned?(guestId: string): Promise<void>;
}

export interface SiteOptions {
	/** Signs session cookies. Keep it private and stable: changing it signs everyone out. */
	secret: Secret;
	/** With a database guests are in PostgreSQL; without one, in memory. */
	db?: Database | null;
	guests?: GuestStore;
	/** Mutes, blocks, voice reports and suspensions (P2.5a); in the database when there is one. */
	safety?: SafetyStore;
	/** The rate limits; {@link DEFAULT_LIMITS} unless tests turn them off with `UNLIMITED`. */
	limits?: Readonly<Limits>;
	/** The wall clock in seconds since the epoch. */
	clock?: () => number;
}

export class Site {
	readonly secret: Secret;
	readonly guests: GuestStore;
	readonly safety: SafetyStore;
	readonly limiters: Limiters;
	readonly clock: () => number;
	/** What sites and apps did, by kind of client and nothing else. */
	readonly counts = new ClientCounts();
	/** Guest id -> their open sockets. */
	private readonly attached = new Map<string, Set<Attached>>();
	private readonly watchers: SiteWatcher[] = [];

	constructor(options: SiteOptions) {
		const db = options.db ?? null;
		this.secret = options.secret;
		this.clock = options.clock ?? wallClock;
		this.guests = options.guests ?? (db ? new DatabaseGuests(db) : new MemoryGuests(this.clock));
		this.safety = options.safety ?? (db ? new DatabaseSafety(db) : new MemorySafety());
		this.limiters = new Limiters(options.limits ?? DEFAULT_LIMITS);
	}

	/** The guest a genuine, unexpired session cookie belongs to, and when it was issued. */
	async sessionGuest(
		cookie: string | null | undefined
	): Promise<{ guest: GuestRecord; issued: number } | null> {
		const session = readSession(this.secret, cookie, this.clock());
		if (!session) return null;
		const guest = await this.guests.get(session.guestId);
		return guest ? { guest, issued: session.issued } : null;
	}

	watch(watcher: SiteWatcher): void {
		this.watchers.push(watcher);
	}

	/** The key a network's limits are kept under: a keyed hash, never the address. */
	network(address: string): string {
		return networkTag(this.secret, address);
	}

	/** Follow a guest's open socket, for {@link rename} and {@link burn}. */
	attach(guestId: string, socket: Attached): void {
		let mine = this.attached.get(guestId);
		if (!mine) this.attached.set(guestId, (mine = new Set()));
		mine.add(socket);
	}

	detach(guestId: string, socket: Attached): void {
		const mine = this.attached.get(guestId);
		if (!mine) return;
		mine.delete(socket);
		if (!mine.size) this.attached.delete(guestId);
	}

	/** How many sockets a guest holds open. */
	sockets(guestId: string): number {
		return this.attached.get(guestId)?.size ?? 0;
	}

	/**
	 * Give a guest the callsign they typed, or with `null` a new random one,
	 * and tell their open sockets. Null if the callsign may not be used.
	 */
	async rename(guest: GuestRecord, typed: string | null): Promise<GuestRecord | null> {
		const callsign = typed === null ? randomCallsign() : cleanCallsign(typed);
		if (callsign === null) return null;
		const renamed = await this.guests.rename(guest.guestId, callsign);
		if (!renamed) return null;
		const message: p.GuestMessage = {
			type: 'guest',
			ref: publicRef(renamed.guestId),
			callsign: renamed.callsign
		};
		for (const socket of this.attached.get(guest.guestId) ?? []) socket.send(message);
		for (const watcher of this.watchers) await watcher.renamed?.(renamed.guestId, renamed.callsign);
		return renamed;
	}

	/**
	 * Burn a guest's identity (D-3): no session opens as them from this moment,
	 * they leave every room, every socket of theirs is closed, and their row
	 * goes, with everything that names them.
	 */
	async burn(guestId: string): Promise<void> {
		await this.guests.markDeleted(guestId);
		for (const watcher of this.watchers) await watcher.burned?.(guestId);
		const ended: p.ErrorMessage = { type: 'error', code: 'unauthorized', message: BURNED_MESSAGE };
		for (const socket of [...(this.attached.get(guestId) ?? [])]) {
			socket.end(ended, CLOSE_SESSION_ENDED);
		}
		this.attached.delete(guestId);
		await this.guests.erase(guestId);
		await this.safety.erase(guestId);
	}

	/**
	 * What a start-up tidies before serving: burns a crash left half-done are
	 * finished, and guests whose sessions have expired are removed.
	 */
	async tidy(): Promise<{ burned: number; forgotten: number }> {
		const pending = await this.guests.pendingDeletions();
		for (const guestId of pending) await this.guests.erase(guestId);
		const forgotten = await this.guests.forget(FORGET_AFTER_SECONDS);
		return { burned: pending.length, forgotten };
	}
}
