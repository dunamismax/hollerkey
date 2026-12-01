/**
 * Where Persistent Channels are kept (P2.1, D-6). An ephemeral room never
 * reaches a store: it and its invites live in the room server's memory alone,
 * and leave no row anywhere.
 *
 * {@link DatabaseRoomStore} keeps a channel as a row of `rooms` and its
 * invites as rows of `room_invites` (only the hashes of its codes), so it
 * survives a restart of `hollerkey-web`: the first join through one of its
 * invites after a restart loads it again. {@link MemoryRoomStore} does the
 * same for a server without a database, for as long as the process runs.
 *
 * A channel nobody joins for 30 days (Q-9) is removed with its invites:
 * every join moves `expires_at` on, and the daily tidy removes channels past
 * theirs.
 */
import { and, eq, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../db/pool.ts';
import { ROOM_MODES, roomInvites, rooms, type RoomMode } from '../db/schema.ts';
import { epochOf } from '../db/time.ts';
import { sameText } from '../api/auth.ts';
import { inviteId, usable, type InviteRecord } from '../api/invites.ts';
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
	/**
	 * The open, unexpired channel an invite usable at `now` opens, found by the
	 * hash of its link's code or (`spoken`) of its spoken code, with the
	 * invite; else null.
	 */
	findByInvite(
		hash: string,
		spoken: boolean,
		now: number
	): Promise<{ room: RoomSettings; invite: StoredInvite } | null>;
	/**
	 * Count a join through an invite. False if it was used up, expired or
	 * revoked meanwhile (a one-time invite someone else used first): then
	 * nobody joins through it.
	 */
	use(invite: StoredInvite, now: number): Promise<boolean>;
	/** Keep another invite of a channel (P2.2). */
	addInvite(invite: InviteRecord): Promise<void>;
	/** How many of a channel's invites still work at `now`. */
	liveInvites(roomId: string, now: number): Promise<number>;
	/** Revoke a channel's invite by its id (`inviteId`); false if it has no such invite. */
	revoke(roomId: string, id: string): Promise<boolean>;
	/** Revoke every invite of a channel and keep `invite` instead, at once (a rotation). */
	rotate(roomId: string, invite: InviteRecord): Promise<void>;
	/** Someone joined: the channel is kept until `expiresAt`. */
	touch(roomId: string, expiresAt: number): Promise<void>;
	/** The host changed the channel's floor (P2.3). */
	setFloor(roomId: string, floor: p.FloorPolicy): Promise<void>;
	/** The host switched the channel's mode (P2.4). */
	setMode(roomId: string, mode: RoomMode): Promise<void>;
	/** The host turned the channel's waiting lobby on or off (P2.4). */
	setLobby(roomId: string, lobby: boolean): Promise<void>;
	/**
	 * Remove the channels unused past their time, with their invites, and the
	 * invites that no longer work; says how many channels.
	 */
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
	/** By the hash of each code, a link's and a spoken one's. */
	readonly #invites = new Map<string, StoredInvite>();
	#nextId = 1;

	async create(room: RoomSettings, invite: InviteRecord): Promise<void> {
		this.#rooms.set(room.id, { ...room, floor: { ...room.floor } });
		await this.addInvite(invite);
	}

	async findByInvite(hash: string, spoken: boolean, now: number) {
		const invite = this.#invites.get(hash);
		const kept = spoken ? invite?.spokenHash : invite?.codeHash;
		if (!invite || !kept || !sameText(kept, hash) || !usable(invite, now)) return null;
		const room = this.#rooms.get(invite.roomId);
		if (!room || (room.expiresAt !== null && room.expiresAt <= now)) return null;
		return { room: { ...room, floor: { ...room.floor } }, invite: { ...invite } };
	}

	async use(invite: StoredInvite, now: number): Promise<boolean> {
		const kept = this.#invites.get(invite.codeHash);
		if (!kept || kept.id !== invite.id || !usable(kept, now)) return false;
		kept.uses += 1;
		return true;
	}

	async addInvite(invite: InviteRecord): Promise<void> {
		const kept: StoredInvite = { ...invite, id: this.#nextId++ };
		this.#invites.set(kept.codeHash, kept);
		if (kept.spokenHash !== null) this.#invites.set(kept.spokenHash, kept);
	}

	#ofRoom(roomId: string): StoredInvite[] {
		return [...new Set(this.#invites.values())].filter((invite) => invite.roomId === roomId);
	}

	#drop(invite: StoredInvite): void {
		this.#invites.delete(invite.codeHash);
		if (invite.spokenHash !== null) this.#invites.delete(invite.spokenHash);
	}

	async liveInvites(roomId: string, now: number): Promise<number> {
		return this.#ofRoom(roomId).filter((invite) => usable(invite, now)).length;
	}

	async revoke(roomId: string, id: string): Promise<boolean> {
		const found = this.#ofRoom(roomId).find((invite) => sameText(inviteId(invite.codeHash), id));
		if (!found) return false;
		this.#drop(found);
		return true;
	}

	async rotate(roomId: string, invite: InviteRecord): Promise<void> {
		for (const old of this.#ofRoom(roomId)) this.#drop(old);
		await this.addInvite(invite);
	}

	async touch(roomId: string, expiresAt: number): Promise<void> {
		const room = this.#rooms.get(roomId);
		if (room) room.expiresAt = expiresAt;
	}

	async setFloor(roomId: string, floor: p.FloorPolicy): Promise<void> {
		const room = this.#rooms.get(roomId);
		if (room) room.floor = { ...floor };
	}

	async setMode(roomId: string, mode: RoomMode): Promise<void> {
		const room = this.#rooms.get(roomId);
		if (room) room.mode = mode;
	}

	async setLobby(roomId: string, lobby: boolean): Promise<void> {
		const room = this.#rooms.get(roomId);
		if (room) room.lobby = lobby;
	}

	async expire(now: number): Promise<number> {
		let gone = 0;
		for (const [id, room] of this.#rooms) {
			if (room.expiresAt === null || room.expiresAt > now) continue;
			this.#rooms.delete(id);
			for (const invite of this.#ofRoom(id)) this.#drop(invite);
			gone += 1;
		}
		for (const invite of new Set(this.#invites.values())) {
			if (!usable(invite, now)) this.#drop(invite);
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

	/** How many invites are kept. */
	get invites(): number {
		return new Set(this.#invites.values()).size;
	}
}

/** The settings a stored row restores, or null if this release cannot read it. */
function restore(row: {
	id: string;
	name: string;
	mode: string;
	options: unknown;
	hostTokenHash: string | null;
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
		floor: floorPolicyOf((row.options as Record<string, unknown>).floor),
		lobby: (row.options as Record<string, unknown>).lobby === true,
		hostKey: row.hostTokenHash
	};
}

/** An invite row that still lets someone in, the clock aside. */
const LIVE = sql`(${roomInvites.revokedAt} IS NULL AND (${roomInvites.kind} <> 'one_time' OR ${roomInvites.uses} = 0) AND (${roomInvites.maxUses} IS NULL OR ${roomInvites.uses} < ${roomInvites.maxUses}))`;

const INVITE_KINDS: readonly string[] = ['permanent', 'expiring', 'one_time', 'max_uses'];

/** An invite's row: a one-time invite keeps no count, as `ck_room_invites_max_uses` asks. */
function inviteRow(invite: InviteRecord) {
	return {
		roomId: invite.roomId,
		codeHash: invite.codeHash,
		spokenCodeHash: invite.spokenHash,
		kind: invite.kind,
		maxUses: invite.kind === 'max_uses' ? invite.maxUses : null,
		uses: invite.uses,
		expiresAt: invite.expiresAt === null ? null : new Date(invite.expiresAt * 1000)
	};
}

/** The invite a row restores, or null if this release cannot read it. */
function inviteOf(row: {
	id: number;
	roomId: string;
	codeHash: string;
	spokenHash: string | null;
	kind: string;
	uses: number;
	maxUses: number | null;
	expiresAt: number | null;
}): StoredInvite | null {
	if (!INVITE_KINDS.includes(row.kind)) return null;
	const kind = row.kind as p.InviteKind;
	return {
		id: row.id,
		roomId: row.roomId,
		codeHash: row.codeHash,
		spokenHash: row.spokenHash,
		kind,
		uses: row.uses,
		maxUses: kind === 'one_time' ? 1 : row.maxUses,
		expiresAt: row.expiresAt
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
				options: { floor: { ...room.floor }, lobby: room.lobby },
				hostTokenHash: room.hostKey,
				expiresAt: room.expiresAt === null ? null : new Date(room.expiresAt * 1000)
			});
			await tx.insert(roomInvites).values(inviteRow(invite));
		});
	}

	async findByInvite(hash: string, spoken: boolean, now: number) {
		const found = await this.db
			.select({
				inviteId: roomInvites.id,
				codeHash: roomInvites.codeHash,
				spokenHash: roomInvites.spokenCodeHash,
				kind: roomInvites.kind,
				uses: roomInvites.uses,
				maxUses: roomInvites.maxUses,
				inviteExpiresAt: epochOf(roomInvites.expiresAt),
				id: rooms.id,
				name: rooms.name,
				mode: rooms.mode,
				options: rooms.options,
				hostTokenHash: rooms.hostTokenHash,
				expiresAt: epochOf(rooms.expiresAt)
			})
			.from(roomInvites)
			.innerJoin(rooms, eq(rooms.id, roomInvites.roomId))
			.where(
				and(
					spoken ? eq(roomInvites.spokenCodeHash, hash) : eq(roomInvites.codeHash, hash),
					LIVE,
					sql`(${roomInvites.expiresAt} IS NULL OR ${roomInvites.expiresAt} > to_timestamp(${now}))`,
					eq(rooms.status, 'open'),
					sql`(${rooms.expiresAt} IS NULL OR ${rooms.expiresAt} > to_timestamp(${now}))`
				)
			);
		if (found.length !== 1) return null;
		const row = found[0];
		const invite = inviteOf({
			...row,
			id: row.inviteId,
			roomId: row.id,
			expiresAt: row.inviteExpiresAt
		});
		if (invite === null) return null;
		const kept = spoken ? invite.spokenHash : invite.codeHash;
		if (kept === null || !sameText(kept, hash) || !usable(invite, now)) return null;
		const room = restore(row);
		return room ? { room, invite } : null;
	}

	async use(invite: StoredInvite, now: number): Promise<boolean> {
		const counted = await this.db
			.update(roomInvites)
			.set({ uses: sql`${roomInvites.uses} + 1` })
			.where(
				and(
					eq(roomInvites.id, invite.id),
					LIVE,
					sql`(${roomInvites.expiresAt} IS NULL OR ${roomInvites.expiresAt} > to_timestamp(${now}))`
				)
			)
			.returning({ id: roomInvites.id });
		return counted.length === 1;
	}

	async addInvite(invite: InviteRecord): Promise<void> {
		await this.db.insert(roomInvites).values(inviteRow(invite));
	}

	async liveInvites(roomId: string, now: number): Promise<number> {
		const [row] = await this.db
			.select({ count: sql<number>`count(*)::int` })
			.from(roomInvites)
			.where(
				and(
					eq(roomInvites.roomId, roomId),
					LIVE,
					sql`(${roomInvites.expiresAt} IS NULL OR ${roomInvites.expiresAt} > to_timestamp(${now}))`
				)
			);
		return row.count;
	}

	async revoke(roomId: string, id: string): Promise<boolean> {
		const rows = await this.db
			.select({ id: roomInvites.id, codeHash: roomInvites.codeHash })
			.from(roomInvites)
			.where(eq(roomInvites.roomId, roomId));
		const found = rows.find((row) => sameText(inviteId(row.codeHash), id));
		if (!found) return false;
		// A revoked invite leaves no row: nothing of it is kept that it could be told by.
		const gone = await this.db
			.delete(roomInvites)
			.where(eq(roomInvites.id, found.id))
			.returning({ id: roomInvites.id });
		return gone.length === 1;
	}

	async rotate(roomId: string, invite: InviteRecord): Promise<void> {
		await this.db.transaction(async (tx) => {
			await tx.delete(roomInvites).where(eq(roomInvites.roomId, roomId));
			await tx.insert(roomInvites).values(inviteRow(invite));
		});
	}

	async touch(roomId: string, expiresAt: number): Promise<void> {
		await this.db
			.update(rooms)
			.set({ lastActiveAt: sql`now()`, expiresAt: sql`to_timestamp(${expiresAt})` })
			.where(eq(rooms.id, roomId));
	}

	async setFloor(roomId: string, floor: p.FloorPolicy): Promise<void> {
		// The other options (the lobby) stay as they are.
		await this.db
			.update(rooms)
			.set({
				options: sql`${rooms.options} || jsonb_build_object('floor', ${JSON.stringify(floor)}::jsonb)`
			})
			.where(eq(rooms.id, roomId));
	}

	async setMode(roomId: string, mode: RoomMode): Promise<void> {
		await this.db.update(rooms).set({ mode }).where(eq(rooms.id, roomId));
	}

	async setLobby(roomId: string, lobby: boolean): Promise<void> {
		await this.db
			.update(rooms)
			.set({ options: sql`${rooms.options} || jsonb_build_object('lobby', ${lobby}::boolean)` })
			.where(eq(rooms.id, roomId));
	}

	async expire(now: number): Promise<number> {
		// ON DELETE CASCADE takes the channel's invites in the same statement.
		const gone = await this.db
			.delete(rooms)
			.where(lt(rooms.expiresAt, sql`to_timestamp(${now})`))
			.returning({ id: rooms.id });
		// And the invites that work no more: expired, used up or revoked.
		await this.db
			.delete(roomInvites)
			.where(or(sql`NOT (${LIVE})`, lt(roomInvites.expiresAt, sql`to_timestamp(${now})`)));
		return gone.length;
	}

	async unreadable(): Promise<number> {
		const rows = await this.db
			.select({
				id: rooms.id,
				name: rooms.name,
				mode: rooms.mode,
				options: rooms.options,
				hostTokenHash: rooms.hostTokenHash,
				expiresAt: epochOf(rooms.expiresAt)
			})
			.from(rooms)
			.where(eq(rooms.status, 'open'));
		return rows.filter((row) => restore(row) === null).length;
	}
}
