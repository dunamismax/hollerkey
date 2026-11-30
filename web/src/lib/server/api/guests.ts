/**
 * Anonymous guests and their callsigns (P0.3, D-3).
 *
 * {@link MemoryGuests} keeps them for a server without a database, and
 * {@link DatabaseGuests} stores them in the `guests` table. A guest is an id
 * and a callsign and two times, and nothing about the person.
 *
 * Burning an identity is two steps, so a crash between them loses nothing:
 * `markDeleted` ends every session at once, and `erase` removes the row, with
 * the mutes, blocks, reports and suspension that name the guest (`ON DELETE
 * CASCADE`). A start-up finishes any burn left half-done (`pendingDeletions`).
 */
import { and, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/pool.ts';
import { guests } from '../db/schema.ts';
import { newGuestId } from './auth.ts';
import { randomCallsign } from './callsigns.ts';

export interface GuestRecord {
	readonly guestId: string;
	readonly callsign: string;
}

export interface GuestStore {
	/** A new guest with a random callsign. */
	create(): Promise<GuestRecord>;
	/** The guest with this id, unless they burned their identity. */
	get(guestId: string): Promise<GuestRecord | null>;
	/** Record a visit. */
	seen(guestId: string): Promise<void>;
	/** Give a guest the callsign they chose, already cleaned; null if there is no such guest. */
	rename(guestId: string, callsign: string): Promise<GuestRecord | null>;
	/**
	 * Mark a guest as burned: from now on `get` does not find them, so no
	 * session opens as them, until `erase` removes them.
	 */
	markDeleted(guestId: string): Promise<void>;
	/** The guests marked burned and not yet erased, as at start-up after a crash. */
	pendingDeletions(): Promise<string[]>;
	/** Remove a guest marked burned, and everything that names them. Does nothing for a guest already erased. */
	erase(guestId: string): Promise<void>;
	/**
	 * Remove every guest last seen more than `seconds` ago, and say how many. With
	 * the lifetime of a session, these are guests no cookie can open any more.
	 */
	forget(seconds: number): Promise<number>;
}

/** Guests for a server without a database: they last as long as the process. */
export class MemoryGuests implements GuestStore {
	private readonly byId = new Map<string, { callsign: string; seenAt: number }>();
	private readonly deleted = new Set<string>();
	private readonly clock: () => number;

	/** @param clock The wall clock in seconds since the epoch. */
	constructor(clock: () => number = () => Date.now() / 1000) {
		this.clock = clock;
	}

	async create(): Promise<GuestRecord> {
		const record = { guestId: newGuestId(), callsign: randomCallsign() };
		this.byId.set(record.guestId, { callsign: record.callsign, seenAt: this.clock() });
		return record;
	}

	async get(guestId: string): Promise<GuestRecord | null> {
		const found = this.deleted.has(guestId) ? undefined : this.byId.get(guestId);
		return found ? { guestId, callsign: found.callsign } : null;
	}

	async seen(guestId: string): Promise<void> {
		const found = this.byId.get(guestId);
		if (found) found.seenAt = this.clock();
	}

	async rename(guestId: string, callsign: string): Promise<GuestRecord | null> {
		const found = this.deleted.has(guestId) ? undefined : this.byId.get(guestId);
		if (!found) return null;
		found.callsign = callsign;
		return { guestId, callsign };
	}

	async markDeleted(guestId: string): Promise<void> {
		if (this.byId.has(guestId)) this.deleted.add(guestId);
	}

	async pendingDeletions(): Promise<string[]> {
		return [...this.deleted];
	}

	async erase(guestId: string): Promise<void> {
		if (!this.deleted.has(guestId)) return;
		this.byId.delete(guestId);
		this.deleted.delete(guestId);
	}

	async forget(seconds: number): Promise<number> {
		const before = this.clock() - seconds;
		let gone = 0;
		for (const [guestId, { seenAt }] of this.byId) {
			if (seenAt >= before) continue;
			this.byId.delete(guestId);
			this.deleted.delete(guestId);
			gone += 1;
		}
		return gone;
	}

	/** How many guests are held, burned ones not yet erased included. */
	get size(): number {
		return this.byId.size;
	}
}

/** Guests in the `guests` table. */
export class DatabaseGuests implements GuestStore {
	readonly db: Database;

	constructor(db: Database) {
		this.db = db;
	}

	async create(): Promise<GuestRecord> {
		const record = { guestId: newGuestId(), callsign: randomCallsign() };
		await this.db.insert(guests).values({ id: record.guestId, callsign: record.callsign });
		return record;
	}

	async get(guestId: string): Promise<GuestRecord | null> {
		const rows = await this.db
			.select({ callsign: guests.callsign })
			.from(guests)
			.where(and(eq(guests.id, guestId), isNull(guests.deletedAt)));
		return rows.length ? { guestId, callsign: rows[0].callsign } : null;
	}

	async seen(guestId: string): Promise<void> {
		await this.db
			.update(guests)
			.set({ lastSeenAt: sql`now()` })
			.where(eq(guests.id, guestId));
	}

	async rename(guestId: string, callsign: string): Promise<GuestRecord | null> {
		const renamed = await this.db
			.update(guests)
			.set({ callsign })
			.where(and(eq(guests.id, guestId), isNull(guests.deletedAt)))
			.returning({ id: guests.id });
		return renamed.length ? { guestId, callsign } : null;
	}

	async markDeleted(guestId: string): Promise<void> {
		await this.db
			.update(guests)
			.set({ deletedAt: sql`now()` })
			.where(and(eq(guests.id, guestId), isNull(guests.deletedAt)));
	}

	async pendingDeletions(): Promise<string[]> {
		const rows = await this.db
			.select({ id: guests.id })
			.from(guests)
			.where(isNotNull(guests.deletedAt))
			.orderBy(guests.deletedAt);
		return rows.map((row) => row.id);
	}

	async erase(guestId: string): Promise<void> {
		// ON DELETE CASCADE takes their mutes, blocks, reports and suspension, and
		// those others set against them, in the same statement.
		await this.db.delete(guests).where(and(eq(guests.id, guestId), isNotNull(guests.deletedAt)));
	}

	async forget(seconds: number): Promise<number> {
		const gone = await this.db
			.delete(guests)
			.where(lt(guests.lastSeenAt, sql`now() - make_interval(secs => ${seconds})`))
			.returning({ id: guests.id });
		return gone.length;
	}
}
