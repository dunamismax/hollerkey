/**
 * Safety records (P2.5a), ported from RiverMind Poker's `safety.ts` (P4.5,
 * P4C.8) and reshaped for rooms.
 *
 * - **Mute and block** (`guest_relations`). A mute is the muter's own: their
 *   page and app turn the person down to silence and nothing else changes. A
 *   block stops audio both ways in every room the two share, at the voice
 *   service's consumers (the member lists carry the pair), and evicts nobody.
 * - **Voice reports** (`voice_reports`). Voice is never recorded, so a report
 *   carries no audio: who, about whom, in which room, and the reporter's
 *   network as a keyed hash (`networkOf`), never an address. A reporter counts
 *   once per person and room. Reports from three people in three rooms from
 *   three networks within a day ({@link speakingDue}, `Q-19`) suspend the
 *   person's speaking for a day (`voice_suspensions`): the voice service
 *   refuses their audio, and they may still listen. So a few friends in one
 *   room, or one person with several guests on one network, cannot silence
 *   anyone. Every report also stays for the 7-day review the owner does by
 *   hand (`Q-8`).
 *
 * {@link MemorySafety} keeps them for a server without a database, as long as
 * the process runs; {@link DatabaseSafety} in PostgreSQL, where a burned
 * guest's rows go with theirs (`ON DELETE CASCADE`).
 */
import { and, asc, eq, gt, or, sql } from 'drizzle-orm';
import type * as p from '../../protocol-v1.ts';
import type { Database } from '../db/pool.ts';
import { guestRelations, RELATION_KINDS, voiceReports, voiceSuspensions } from '../db/schema.ts';
import { epochOf } from '../db/time.ts';

export { RELATION_KINDS };

/** One guest's report of another in a room's voice. */
export interface VoiceReport {
	reporterId: string;
	targetId: string;
	roomId: string;
	/** The reporter's network, as a keyed hash. */
	network: string;
	/** Seconds since the epoch. */
	at: number;
}

/** How many reports, from how many people, rooms and networks, suspend a guest's speaking (`Q-19`). */
export const VOICE_REPORTS_TO_SUSPEND = 3;
/** The day within which they must come, and how long the suspension lasts. */
export const VOICE_REPORT_WINDOW_SECONDS = 24 * 3600;
export const VOICE_SUSPENSION_SECONDS = 24 * 3600;
/** How many of a guest's newest reports the rule looks through. */
const VOICE_REPORTS_LOOKED_AT = 30;

/**
 * Whether these reports against one guest suspend their speaking at `at`:
 * {@link VOICE_REPORTS_TO_SUSPEND} of them from the day before, each from a
 * different person, in a different room and from a different network.
 */
export function speakingDue(reports: readonly VoiceReport[], at: number): boolean {
	const counted = reports
		.filter((one) => one.at <= at && at - one.at < VOICE_REPORT_WINDOW_SECONDS)
		.slice(-VOICE_REPORTS_LOOKED_AT);
	const apart = (chosen: VoiceReport[], one: VoiceReport) =>
		chosen.every(
			(other) =>
				other.reporterId !== one.reporterId &&
				other.roomId !== one.roomId &&
				other.network !== one.network
		);
	// The smallest search there is: a few reports, a few to choose.
	const choose = (from: number, chosen: VoiceReport[]): boolean => {
		if (chosen.length === VOICE_REPORTS_TO_SUSPEND) return true;
		for (let index = from; index < counted.length; index += 1) {
			if (apart(chosen, counted[index]) && choose(index + 1, [...chosen, counted[index]])) {
				return true;
			}
		}
		return false;
	};
	return choose(0, []);
}

export interface SafetyStore {
	/** Everyone `guestId` has muted or blocked, oldest first. */
	relations(guestId: string): Promise<{ targetId: string; kind: p.RelationKind }[]>;
	setRelation(guestId: string, targetId: string, kind: p.RelationKind): Promise<void>;
	/** False if there was none. */
	removeRelation(guestId: string, targetId: string): Promise<boolean>;
	/** The guests `guestId` blocked or was blocked by. */
	blocksInvolving(guestId: string): Promise<Set<string>>;
	/** Record a report. False if the reporter reported this person in this room before. */
	report(report: VoiceReport): Promise<boolean>;
	/** Reports against `targetId` made after `since`, oldest first. */
	reportsAgainst(targetId: string, since: number): Promise<VoiceReport[]>;
	/** Suspend `guestId`'s speaking until `until`, unless it already lasts longer. */
	suspendSpeaking(guestId: string, until: number): Promise<void>;
	/** When `guestId`'s speaking suspension ends, if it has not ended by `at`. */
	speakingSuspendedUntil(guestId: string, at: number): Promise<number | null>;
	/** Forget a burned guest (memory alone: the database drops their rows with them). */
	erase(guestId: string): Promise<void>;
}

/**
 * Record a report's effect: when it completes {@link speakingDue}, the
 * guest's speaking is suspended for a day from now. Returns when the
 * suspension ends, or null when this report changed nothing.
 */
export async function suspendIfDue(
	store: SafetyStore,
	targetId: string,
	at: number
): Promise<number | null> {
	const reports = await store.reportsAgainst(targetId, at - VOICE_REPORT_WINDOW_SECONDS);
	if (!speakingDue(reports, at)) return null;
	const until = at + VOICE_SUSPENSION_SECONDS;
	const before = await store.speakingSuspendedUntil(targetId, at);
	if (before !== null && before >= until) return null;
	await store.suspendSpeaking(targetId, until);
	return until;
}

/** Safety records for a server without a database. */
export class MemorySafety implements SafetyStore {
	readonly #related = new Map<string, Map<string, p.RelationKind>>();
	readonly #reports: VoiceReport[] = [];
	readonly #suspended = new Map<string, number>();

	async relations(guestId: string) {
		return [...(this.#related.get(guestId) ?? [])].map(([targetId, kind]) => ({ targetId, kind }));
	}

	async setRelation(guestId: string, targetId: string, kind: p.RelationKind): Promise<void> {
		let mine = this.#related.get(guestId);
		if (!mine) this.#related.set(guestId, (mine = new Map()));
		mine.set(targetId, kind);
	}

	async removeRelation(guestId: string, targetId: string): Promise<boolean> {
		return this.#related.get(guestId)?.delete(targetId) ?? false;
	}

	async blocksInvolving(guestId: string): Promise<Set<string>> {
		const found = new Set<string>();
		for (const [owner, targets] of this.#related) {
			for (const [target, kind] of targets) {
				if (kind !== 'block') continue;
				if (owner === guestId) found.add(target);
				if (target === guestId) found.add(owner);
			}
		}
		return found;
	}

	async report(report: VoiceReport): Promise<boolean> {
		const repeat = this.#reports.some(
			(one) =>
				one.reporterId === report.reporterId &&
				one.targetId === report.targetId &&
				one.roomId === report.roomId
		);
		if (repeat) return false;
		this.#reports.push({ ...report });
		return true;
	}

	async reportsAgainst(targetId: string, since: number): Promise<VoiceReport[]> {
		return this.#reports.filter((one) => one.targetId === targetId && one.at > since);
	}

	async suspendSpeaking(guestId: string, until: number): Promise<void> {
		this.#suspended.set(guestId, Math.max(until, this.#suspended.get(guestId) ?? 0));
	}

	async speakingSuspendedUntil(guestId: string, at: number): Promise<number | null> {
		const until = this.#suspended.get(guestId);
		return until !== undefined && until > at ? until : null;
	}

	async erase(guestId: string): Promise<void> {
		this.#related.delete(guestId);
		for (const targets of this.#related.values()) targets.delete(guestId);
		for (let at = this.#reports.length - 1; at >= 0; at -= 1) {
			const one = this.#reports[at];
			if (one.reporterId === guestId || one.targetId === guestId) this.#reports.splice(at, 1);
		}
		this.#suspended.delete(guestId);
	}
}

/** Safety records in `guest_relations`, `voice_reports` and `voice_suspensions`. */
export class DatabaseSafety implements SafetyStore {
	readonly db: Database;

	constructor(db: Database) {
		this.db = db;
	}

	async relations(guestId: string) {
		const rows = await this.db
			.select({ targetId: guestRelations.targetId, kind: guestRelations.kind })
			.from(guestRelations)
			.where(eq(guestRelations.guestId, guestId))
			.orderBy(asc(guestRelations.targetId));
		return rows.filter((row) => RELATION_KINDS.includes(row.kind));
	}

	async setRelation(guestId: string, targetId: string, kind: p.RelationKind): Promise<void> {
		await this.db
			.insert(guestRelations)
			.values({ guestId, targetId, kind })
			.onConflictDoUpdate({
				target: [guestRelations.guestId, guestRelations.targetId],
				set: { kind }
			});
	}

	async removeRelation(guestId: string, targetId: string): Promise<boolean> {
		const gone = await this.db
			.delete(guestRelations)
			.where(and(eq(guestRelations.guestId, guestId), eq(guestRelations.targetId, targetId)))
			.returning({ targetId: guestRelations.targetId });
		return gone.length > 0;
	}

	async blocksInvolving(guestId: string): Promise<Set<string>> {
		const rows = await this.db
			.select({ owner: guestRelations.guestId, target: guestRelations.targetId })
			.from(guestRelations)
			.where(
				and(
					eq(guestRelations.kind, 'block'),
					or(eq(guestRelations.guestId, guestId), eq(guestRelations.targetId, guestId))
				)
			);
		return new Set(rows.map((row) => (row.owner === guestId ? row.target : row.owner)));
	}

	async report(report: VoiceReport): Promise<boolean> {
		// `uq_voice_reports_reporter_id_target_id_room_id` counts a reporter once per person and room.
		const made = await this.db
			.insert(voiceReports)
			.values({
				reporterId: report.reporterId,
				targetId: report.targetId,
				roomId: report.roomId,
				reporterNetwork: report.network,
				createdAt: new Date(report.at * 1000)
			})
			.onConflictDoNothing()
			.returning({ id: voiceReports.id });
		return made.length === 1;
	}

	async reportsAgainst(targetId: string, since: number): Promise<VoiceReport[]> {
		return this.db
			.select({
				reporterId: voiceReports.reporterId,
				targetId: voiceReports.targetId,
				roomId: voiceReports.roomId,
				network: voiceReports.reporterNetwork,
				at: epochOf(voiceReports.createdAt)
			})
			.from(voiceReports)
			.where(
				and(eq(voiceReports.targetId, targetId), gt(voiceReports.createdAt, new Date(since * 1000)))
			)
			.orderBy(asc(voiceReports.id));
	}

	async suspendSpeaking(guestId: string, until: number): Promise<void> {
		await this.db
			.insert(voiceSuspensions)
			.values({ guestId, until: new Date(until * 1000) })
			.onConflictDoUpdate({
				target: voiceSuspensions.guestId,
				set: { until: sql`greatest(${voiceSuspensions.until}, excluded.until)` }
			});
	}

	async speakingSuspendedUntil(guestId: string, at: number): Promise<number | null> {
		const [row] = await this.db
			.select({ until: epochOf(voiceSuspensions.until) })
			.from(voiceSuspensions)
			.where(
				and(eq(voiceSuspensions.guestId, guestId), gt(voiceSuspensions.until, new Date(at * 1000)))
			);
		return row?.until ?? null;
	}

	async erase(): Promise<void> {
		// The rows that name a burned guest go with theirs.
	}
}
