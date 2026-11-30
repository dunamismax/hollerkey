/**
 * Where Persistent Channels are kept (P2.1, D-6). An ephemeral room never
 * reaches a store: it and its invites live in the room server's memory alone,
 * and leave no row anywhere.
 *
 * {@link DatabaseRoomStore} keeps a channel as a row of `rooms` and its
 * invites as rows of `room_invites` (only the hash of each code), so it
 * survives a restart of `hollerkey-web`: the first join through one of its
 * invites after a restart loads it again. {@link MemoryRoomStore} does the
 * same for a server without a database, for as long as the process runs.
 *
 * A channel nobody joins for 30 days (Q-9) is removed with its invites:
 * every join moves `expires_at` on, and the daily tidy removes channels past
 * theirs.
 */
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/pool.ts';
import { ROOM_MODES, roomInvites, rooms, type RoomMode } from '../db/schema.ts';
import { epochOf } from '../db/time.ts';
import { sameText } from '../api/auth.ts';
import { usable, type InviteRecord } from '../api/invites.ts';
import type * as p from '../../protocol-v1.ts';
import { floorPolicyOf } from './floor.ts';
import { isRoomId, type RoomSettings } from './room.ts';

/** How long an unused Persistent Channel is kept (Q-9). */
export const CHANNEL_DAYS = 30;
export const CHANNEL_SECONDS = CHANNEL_DAYS * 24 * 3600;

/** A stored invite: its record and its row's id. */
export interface StoredInvite extends InviteRecord {
	readonly id: number;
}

export interface RoomStore {
	/** Keep a new channel and its first invite. */
	create(room: RoomSettings, invite: InviteRecord): Promise<void>;
	/** The open, unexpired channel a usable invite opens, with the invite; else null. */
	findByInvite(
		codeHash: string,
		now: number
	): Promise<{ room: RoomSettings; invite: StoredInvite } | null>;
	/**
	 * Count a join through an invite. False if it was used up meanwhile (a
	 * one-time invite someone else used first): then nobody joins through it.
	 */
	use(invite: StoredInvite): Promise<boolean>;
	/** Someone joined: the channel is kept until `expiresAt`. */
	touch(roomId: string, expiresAt: number): Promise<void>;
	/** The host changed the channel's floor (P2.3). */
	setFloor(roomId: string, floor: p.FloorPolicy): Promise<void>;
	/** Remove the channels unused past their time, with their invites; says how many. */
	expire(now: number): Promise<number>;
	/**
	 * Read every open channel as a start-up would restore it, and say how many
	 * could not be read (a release candidate's check: it only reads).
	 */
	unreadable(): Promise<number>;
}

const isMode = (mode: unknown): mode is RoomMode => ROOM_MODES.includes(mode as RoomMode);

/** Channels for a server without a database: they last as long as the process. */
export class MemoryRoomStore implements RoomStore {
	readonly #rooms = new Map<string, RoomSettings>();
	readonly #invites = new Map<string, StoredInvite>();
	#nextId = 1;

	async create(room: RoomSettings, invite: InviteRecord): Promise<void> {
		this.#rooms.set(room.id, { ...room, floor: { ...room.floor } });
		this.#invites.set(invite.codeHash, { ...invite, id: this.#nextId++ });
	}

	async findByInvite(codeHash: string, now: number) {
		const invite = this.#invites.get(codeHash);
		if (!invite || !sameText(invite.codeHash, codeHash) || !usable(invite)) return null;
		const room = this.#rooms.get(invite.roomId);
		if (!room || (room.expiresAt !== null && room.expiresAt <= now)) return null;
		return { room: { ...room, floor: { ...room.floor } }, invite: { ...invite } };
	}

	async use(invite: StoredInvite): Promise<boolean> {
		const kept = this.#invites.get(invite.codeHash);
		if (!kept || !usable(kept)) return false;
		kept.uses += 1;
		return true;
	}

	async touch(roomId: string, expiresAt: number): Promise<void> {
		const room = this.#rooms.get(roomId);
		if (room) room.expiresAt = expiresAt;
	}

	async setFloor(roomId: string, floor: p.FloorPolicy): Promise<void> {
		const room = this.#rooms.get(roomId);
		if (room) room.floor = { ...floor };
	}

	async expire(now: number): Promise<number> {
		let gone = 0;
		for (const [id, room] of this.#rooms) {
			if (room.expiresAt === null || room.expiresAt > now) continue;
			this.#rooms.delete(id);
			for (const [hash, invite] of this.#invites) {
				if (invite.roomId === id) this.#invites.delete(hash);
			}
			gone += 1;
		}
		return gone;
	}

	async unreadable(): Promise<number> {
		return 0;
	}

	/** How many channels are kept. */
	get size(): number {
		return this.#rooms.size;
	}
}

/** The settings a stored row restores, or null if this release cannot read it. */
function restore(row: {
	id: string;
	name: string;
	mode: string;
	options: unknown;
	expiresAt: number | null;
}): RoomSettings | null {
	if (!isRoomId(row.id) || !isMode(row.mode)) return null;
	if (typeof row.options !== 'object' || row.options === null || Array.isArray(row.options)) {
		return null;
	}
	return {
		id: row.id,
		name: row.name,
		mode: row.mode,
		persistent: true,
		direct: false,
		expiresAt: row.expiresAt,
		// A row from before P2.3, or one this release cannot read, gets the default floor.
		floor: floorPolicyOf((row.options as Record<string, unknown>).floor)
	};
}

/** Channels in `rooms` and `room_invites`. */
export class DatabaseRoomStore implements RoomStore {
	readonly db: Database;

	constructor(db: Database) {
		this.db = db;
	}

	async create(room: RoomSettings, invite: InviteRecord): Promise<void> {
		if (!room.persistent) throw new Error('an ephemeral room is never stored');
		await this.db.transaction(async (tx) => {
			await tx.insert(rooms).values({
				id: room.id,
				name: room.name,
				mode: room.mode,
				options: { floor: { ...room.floor } },
				expiresAt: room.expiresAt === null ? null : new Date(room.expiresAt * 1000)
			});
			await tx.insert(roomInvites).values({
				roomId: room.id,
				codeHash: invite.codeHash,
				kind: invite.kind,
				uses: invite.uses
			});
		});
	}

	async findByInvite(codeHash: string, now: number) {
		const found = await this.db
			.select({
				inviteId: roomInvites.id,
				codeHash: roomInvites.codeHash,
				kind: roomInvites.kind,
				uses: roomInvites.uses,
				id: rooms.id,
				name: rooms.name,
				mode: rooms.mode,
				options: rooms.options,
				expiresAt: epochOf(rooms.expiresAt)
			})
			.from(roomInvites)
			.innerJoin(rooms, eq(rooms.id, roomInvites.roomId))
			.where(
				and(
					eq(roomInvites.codeHash, codeHash),
					sql`${roomInvites.revokedAt} IS NULL`,
					sql`(${roomInvites.expiresAt} IS NULL OR ${roomInvites.expiresAt} > to_timestamp(${now}))`,
					eq(rooms.status, 'open'),
					sql`(${rooms.expiresAt} IS NULL OR ${rooms.expiresAt} > to_timestamp(${now}))`
				)
			);
		if (found.length !== 1) return null;
		const row = found[0];
		// The kinds P2.2 adds (expiring, counted) are not handed out yet; a row of
		// one is read as this release understands it, or not at all.
		if (row.kind !== 'permanent' && row.kind !== 'one_time') return null;
		const invite: StoredInvite = {
			id: row.inviteId,
			roomId: row.id,
			codeHash: row.codeHash,
			kind: row.kind,
			uses: row.uses
		};
		if (!sameText(invite.codeHash, codeHash) || !usable(invite)) return null;
		const room = restore(row);
		return room ? { room, invite } : null;
	}

	async use(invite: StoredInvite): Promise<boolean> {
		const counted = await this.db
			.update(roomInvites)
			.set({ uses: sql`${roomInvites.uses} + 1` })
			.where(
				and(
					eq(roomInvites.id, invite.id),
					sql`(${roomInvites.kind} <> 'one_time' OR ${roomInvites.uses} = 0)`
				)
			)
			.returning({ id: roomInvites.id });
		return counted.length === 1;
	}

	async touch(roomId: string, expiresAt: number): Promise<void> {
		await this.db
			.update(rooms)
			.set({ lastActiveAt: sql`now()`, expiresAt: sql`to_timestamp(${expiresAt})` })
			.where(eq(rooms.id, roomId));
	}

	async setFloor(roomId: string, floor: p.FloorPolicy): Promise<void> {
		// The other options P2.4 adds stay as they are.
		await this.db
			.update(rooms)
			.set({
				options: sql`${rooms.options} || jsonb_build_object('floor', ${JSON.stringify(floor)}::jsonb)`
			})
			.where(eq(rooms.id, roomId));
	}

	async expire(now: number): Promise<number> {
		// ON DELETE CASCADE takes the channel's invites in the same statement.
		const gone = await this.db
			.delete(rooms)
			.where(lt(rooms.expiresAt, sql`to_timestamp(${now})`))
			.returning({ id: rooms.id });
		return gone.length;
	}

	async unreadable(): Promise<number> {
		const rows = await this.db
			.select({
				id: rooms.id,
				name: rooms.name,
				mode: rooms.mode,
				options: rooms.options,
				expiresAt: epochOf(rooms.expiresAt)
			})
			.from(rooms)
			.where(eq(rooms.status, 'open'));
		return rows.filter((row) => restore(row) === null).length;
	}
}
