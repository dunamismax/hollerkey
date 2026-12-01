// The owner's counts (P6.2, from RiverMind a262910): what the live server and its
// voice service have seen, as numbers and never as who. `node build/counts.js`
// reads them through the admin socket (server/admin.ts) as root on ubuntu-vm, and
// deploy/update.sh prints them after each deploy. There is no third-party
// analytics (D-3): nothing here leaves the host.
//
// Three sources: the running rooms in this process's memory (`Rooms.tally`),
// totals from the database (guests, Persistent Channels, voice reports), and the
// voice service's own tally on its loopback port (`GET /counts`, `VoiceTally`),
// which counts rooms, people in voice, departures by close code and failed
// connections. No room id, invite, callsign, address or guest id is in any of them.

import { sql } from 'drizzle-orm';
import type { Database } from '../db/pool.ts';
import type { RoomTally } from '../room/rooms.ts';
import type { VoiceTally } from '../voice/service.ts';

/** Totals from the database, or null without one. */
export interface StoredCounts {
	/** Guests that exist (burned ones left out), made in the last 24 hours, and seen in them. */
	guests: number;
	guests_new_day: number;
	guests_seen_day: number;
	/** Open Persistent Channels, and of them those someone joined in the last 24 hours. */
	channels: number;
	channels_used_day: number;
	/** Voice reports made in the last 24 hours, and speaking suspensions in force. */
	reports_day: number;
	suspended: number;
}

/** What `GET /counts` on the admin socket answers. */
export interface SiteCounts {
	/** When this server started and when it answered, in seconds since the epoch. */
	since: number;
	now: number;
	rooms: RoomTally;
	stored: StoredCounts | null;
	/** Errors this process has logged since it started. */
	errors: number;
	/** The voice service's tally; null without one, `unreachable` when it did not answer. */
	voice: VoiceTally | null | 'unreachable';
}

/** The database's totals, in one query. */
export async function storedCounts(db: Database): Promise<StoredCounts> {
	const day = sql`now() - interval '1 day'`;
	const result = await db.execute(sql`
		SELECT
			(SELECT count(*) FROM guests WHERE deleted_at IS NULL) AS guests,
			(SELECT count(*) FROM guests WHERE deleted_at IS NULL AND created_at > ${day}) AS guests_new_day,
			(SELECT count(*) FROM guests WHERE deleted_at IS NULL AND last_seen_at > ${day}) AS guests_seen_day,
			(SELECT count(*) FROM rooms WHERE status = 'open') AS channels,
			(SELECT count(*) FROM rooms WHERE status = 'open' AND last_active_at > ${day}) AS channels_used_day,
			(SELECT count(*) FROM voice_reports WHERE created_at > ${day}) AS reports_day,
			(SELECT count(*) FROM voice_suspensions WHERE until > now()) AS suspended
	`);
	const row = result.rows[0] as Record<keyof StoredCounts, string | number>;
	return {
		guests: Number(row.guests),
		guests_new_day: Number(row.guests_new_day),
		guests_seen_day: Number(row.guests_seen_day),
		channels: Number(row.channels),
		channels_used_day: Number(row.channels_used_day),
		reports_day: Number(row.reports_day),
		suspended: Number(row.suspended)
	};
}

/** The voice service's tally from `base` (HOLLERKEY_VOICE_URL), within two seconds. */
export async function voiceTally(base: string): Promise<VoiceTally | 'unreachable'> {
	try {
		const response = await fetch(new URL('/counts', base), { signal: AbortSignal.timeout(2000) });
		if (!response.ok) return 'unreachable';
		return (await response.json()) as VoiceTally;
	} catch {
		return 'unreachable';
	}
}

let errorsLogged = 0;
let counting = false;

/**
 * Count every error this process logs from now on (`console.error`), for
 * {@link SiteCounts.errors}. The live server calls it once at start-up.
 */
export function countErrors(target: Console = console): void {
	if (counting) return;
	counting = true;
	const log = target.error.bind(target);
	target.error = (...args: unknown[]) => {
		errorsLogged++;
		log(...args);
	};
}

/** Errors logged since {@link countErrors} was called. */
export function errorCount(): number {
	return errorsLogged;
}
