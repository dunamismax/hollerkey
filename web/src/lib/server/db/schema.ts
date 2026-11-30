/**
 * The site database (P0.2): what HollerKey keeps in PostgreSQL, and nothing more.
 *
 * An ephemeral room, the default, lives in the server's memory alone and writes
 * no row here (D-6): `rooms` and `room_invites` hold persistent channels only.
 * There is no table of messages, members or calls, because none is kept (D-1).
 *
 * Constraint names follow one convention (`pk_<table>`, `fk_<table>_<column>_<referred>`,
 * `ix_<table>_<column>`, `uq_…`, `ck_<table>_<name>`), and the columns of each table stay
 * in their order in the database: later migrations append.
 *
 * Tables are unqualified: they live in the first schema on the connection's
 * `search_path`, which is `app` for the site's roles on ubuntu-vm
 * (`deploy/setup-database.sh`) and `public` locally and in CI.
 */
import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique,
	varchar
} from 'drizzle-orm/pg-core';

/** A `timestamp with time zone` column. */
const stamp = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** When the row was made, set by the database. */
const now = (name: string) => stamp(name).defaultNow().notNull();

/** A `bigint` identity key, read as a JavaScript number: it stays far below 2^53. */
const identity = (name: string) => bigint(name, { mode: 'number' }).generatedByDefaultAsIdentity();

/** A guest's or a room's id: opaque text the server makes. */
const id = (name: string) => varchar(name, { length: 64 });

/** A SHA-256 or HMAC-SHA256 digest in hex, or a keyed hash cut shorter. */
const digest = (name: string) => varchar(name, { length: 64 });

/** The three voice modes a room runs in (D-4). */
export const ROOM_MODES = ['walkie_talkie', 'call', 'meeting'] as const;
export type RoomMode = (typeof ROOM_MODES)[number];

/** How an invite stops working (D-5). A permanent one works until it is revoked. */
export const INVITE_KINDS = ['permanent', 'expiring', 'one_time', 'max_uses'] as const;
export type InviteKind = (typeof INVITE_KINDS)[number];

/** What one guest set against another: both are the guest's own, and neither evicts anyone. */
export const RELATION_KINDS = ['mute', 'block'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

/**
 * An anonymous guest, made on their first visit (D-3). Their session cookie is
 * signed by the server, so no session rows are stored. A callsign is theirs to
 * change and need not be unique.
 */
export const guests = pgTable(
	'guests',
	{
		id: id('id').notNull(),
		callsign: text('callsign').notNull(),
		createdAt: now('created_at'),
		lastSeenAt: now('last_seen_at'),
		/** When the guest burned their identity: from then no session opens as them. */
		deletedAt: stamp('deleted_at')
	},
	(t) => [primaryKey({ name: 'pk_guests', columns: [t.id] })]
);

/**
 * A persistent channel (D-6): a room its makers chose to keep, which survives a
 * restart. Ephemeral rooms never have a row. `expires_at` is when an unused
 * channel is cleaned up (Q-9), moved on each time someone joins.
 */
export const rooms = pgTable(
	'rooms',
	{
		id: id('id').notNull(),
		name: text('name').notNull(),
		mode: varchar('mode', { length: 16 }).$type<RoomMode>().notNull(),
		/** The room's settings, such as floor control and the waiting lobby, as the room server reads them. */
		options: jsonb('options').$type<Record<string, unknown>>().default({}).notNull(),
		/** The hash of the host's token, for a room made with host controls; null without them. */
		hostTokenHash: digest('host_token_hash'),
		locked: boolean('locked').default(false).notNull(),
		status: varchar('status', { length: 16 }).$type<'open' | 'closed'>().default('open').notNull(),
		createdAt: now('created_at'),
		lastActiveAt: now('last_active_at'),
		expiresAt: stamp('expires_at')
	},
	(t) => [
		primaryKey({ name: 'pk_rooms', columns: [t.id] }),
		index('ix_rooms_expires_at').on(t.expiresAt),
		check('ck_rooms_mode', sql`mode IN ('walkie_talkie', 'call', 'meeting')`),
		check('ck_rooms_status', sql`status IN ('open', 'closed')`)
	]
);

/**
 * A way into a persistent channel (D-5). Only hashes of the link's code and of
 * the short spoken code are kept, so a copy of the database opens no room.
 */
export const roomInvites = pgTable(
	'room_invites',
	{
		id: identity('id'),
		roomId: id('room_id').notNull(),
		codeHash: digest('code_hash').notNull(),
		spokenCodeHash: digest('spoken_code_hash'),
		kind: varchar('kind', { length: 16 }).$type<InviteKind>().notNull(),
		maxUses: integer('max_uses'),
		uses: integer('uses').default(0).notNull(),
		expiresAt: stamp('expires_at'),
		revokedAt: stamp('revoked_at'),
		createdAt: now('created_at')
	},
	(t) => [
		primaryKey({ name: 'pk_room_invites', columns: [t.id] }),
		foreignKey({
			name: 'fk_room_invites_room_id_rooms',
			columns: [t.roomId],
			foreignColumns: [rooms.id]
		}).onDelete('cascade'),
		unique('uq_room_invites_code_hash').on(t.codeHash),
		unique('uq_room_invites_spoken_code_hash').on(t.spokenCodeHash),
		index('ix_room_invites_room_id').on(t.roomId),
		check('ck_room_invites_kind', sql`kind IN ('permanent', 'expiring', 'one_time', 'max_uses')`),
		check('ck_room_invites_uses', sql`uses >= 0`),
		check('ck_room_invites_max_uses', sql`(kind = 'max_uses') = (max_uses IS NOT NULL)`),
		check('ck_room_invites_max_uses_positive', sql`max_uses IS NULL OR max_uses >= 1`),
		check('ck_room_invites_expiring', sql`kind <> 'expiring' OR expires_at IS NOT NULL`)
	]
);

/** A guest muting or blocking another. */
export const guestRelations = pgTable(
	'guest_relations',
	{
		guestId: id('guest_id').notNull(),
		targetId: id('target_id').notNull(),
		kind: varchar('kind', { length: 16 }).$type<RelationKind>().notNull()
	},
	(t) => [
		primaryKey({ name: 'pk_guest_relations', columns: [t.guestId, t.targetId] }),
		foreignKey({
			name: 'fk_guest_relations_guest_id_guests',
			columns: [t.guestId],
			foreignColumns: [guests.id]
		}).onDelete('cascade'),
		foreignKey({
			name: 'fk_guest_relations_target_id_guests',
			columns: [t.targetId],
			foreignColumns: [guests.id]
		}).onDelete('cascade'),
		index('ix_guest_relations_target_id').on(t.targetId),
		check('ck_guest_relations_kind', sql`kind IN ('mute', 'block')`),
		check('ck_guest_relations_not_self', sql`guest_id <> target_id`)
	]
);

/**
 * One guest reporting what another said in voice. The room is named by an
 * opaque reference with no foreign key, since most rooms have no row, and the
 * reporter's network by a keyed hash (`networkOf`), never an address.
 */
export const voiceReports = pgTable(
	'voice_reports',
	{
		id: identity('id'),
		reporterId: id('reporter_id').notNull(),
		targetId: id('target_id').notNull(),
		roomId: id('room_id').notNull(),
		reporterNetwork: digest('reporter_network').notNull(),
		createdAt: now('created_at')
	},
	(t) => [
		primaryKey({ name: 'pk_voice_reports', columns: [t.id] }),
		foreignKey({
			name: 'fk_voice_reports_reporter_id_guests',
			columns: [t.reporterId],
			foreignColumns: [guests.id]
		}).onDelete('cascade'),
		foreignKey({
			name: 'fk_voice_reports_target_id_guests',
			columns: [t.targetId],
			foreignColumns: [guests.id]
		}).onDelete('cascade'),
		unique('uq_voice_reports_reporter_id_target_id_room_id').on(t.reporterId, t.targetId, t.roomId),
		index('ix_voice_reports_target_id_created_at').on(t.targetId, t.createdAt),
		check('ck_voice_reports_not_self', sql`reporter_id <> target_id`)
	]
);

/**
 * A guest whose speaking is suspended, after voice reports from three people in
 * three rooms from three networks within a day. Until `until` the voice service
 * refuses their audio; they may still listen.
 */
export const voiceSuspensions = pgTable(
	'voice_suspensions',
	{
		guestId: id('guest_id').notNull(),
		until: stamp('until').notNull(),
		createdAt: now('created_at')
	},
	(t) => [
		primaryKey({ name: 'pk_voice_suspensions', columns: [t.guestId] }),
		foreignKey({
			name: 'fk_voice_suspensions_guest_id_guests',
			columns: [t.guestId],
			foreignColumns: [guests.id]
		}).onDelete('cascade')
	]
);
