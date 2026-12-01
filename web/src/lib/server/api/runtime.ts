/**
 * The {@link Site}, the API handler and the socket server of a running Node
 * server, made from its environment (P0.3).
 *
 * Environment:
 *   HOLLERKEY_SECRET           the secret that signs session cookies, or
 *   HOLLERKEY_SECRET_FILE      a file holding it, made (0600) if missing. The
 *                              live server's is /var/lib/hollerkey/secret.
 *                              Without either, the server makes one for itself
 *                              and sessions last until it restarts.
 *   DATABASE_URL               PostgreSQL for guests (and, from Phase 2,
 *                              persistent channels and safety records); without
 *                              one everything lives in memory.
 *   HOLLERKEY_ALLOWED_ORIGINS  other origins whose pages may use the API and
 *                              the socket, comma-separated.
 *   HOLLERKEY_VOICE_URL        the voice service on loopback, such as
 *                              http://127.0.0.1:4325: rooms tell it their
 *                              members and give their members voice tokens.
 *                              Without it rooms have no voice. A release
 *                              candidate never uses it.
 *
 * `server/index.ts` makes one at start-up and serves the API ahead of
 * SvelteKit's handler and the sockets on `/ws`. A release candidate
 * (`HOLLERKEY_CANDIDATE=1`) makes one too but never starts it or serves from
 * it: it only answers `candidateChecks` on /healthz, and changes nothing.
 */
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { sql } from 'drizzle-orm';
import { errorCount, storedCounts, voiceTally, type SiteCounts } from './counts.ts';
import { createDatabase, createPool, schema } from '../db/pool.ts';
import { createApi, type ApiHandler } from './api.ts';
import type { Secret } from './auth.ts';
import { Site } from './site.ts';
import { createSocketServer, type SocketServer } from './socket.ts';
import { consoleLog, httpVoiceLink, Voice } from './voice.ts';
import { voiceKey } from '../voice/tokens.ts';
import { wallClock } from '../db/time.ts';
import { Rooms } from '../room/rooms.ts';
import { DatabaseRoomStore, MemoryRoomStore } from '../room/store.ts';

export const SECRET_ENV = 'HOLLERKEY_SECRET';
export const SECRET_FILE_ENV = 'HOLLERKEY_SECRET_FILE';

/** How often a running server removes guests whose sessions have expired. */
const TIDY_MS = 24 * 3600 * 1000;

type Env = Record<string, string | undefined>;

/** The fewest characters a secret has: one shorter could be guessed. */
export const SECRET_MIN = 16;

function checked(secret: string, from: string): Secret {
	if (secret.length < SECRET_MIN) {
		throw new Error(`${from} holds a secret shorter than ${SECRET_MIN} characters`);
	}
	return Buffer.from(secret, 'utf8');
}

/** The session secret from `HOLLERKEY_SECRET` or a file, made if missing; null when neither is set. */
export function loadSecret(env: Env = process.env): Secret | null {
	const value = env[SECRET_ENV];
	if (value) return checked(value, SECRET_ENV);
	const file = env[SECRET_FILE_ENV];
	if (!file) return null;
	if (!existsSync(file)) {
		mkdirSync(dirname(file), { recursive: true });
		try {
			const fd = openSync(file, 'wx', 0o600);
			writeSync(fd, randomBytes(32).toString('hex') + '\n');
			closeSync(fd);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
		}
	}
	return checked(readFileSync(file, 'utf8').trim(), SECRET_FILE_ENV);
}

/** The origins `HOLLERKEY_ALLOWED_ORIGINS` names, separated by commas. */
export function originsFrom(text: string | undefined): string[] {
	return (text ?? '')
		.split(',')
		.map((origin) => origin.trim())
		.filter((origin) => origin !== '');
}

export interface Runtime {
	site: Site;
	rooms: Rooms;
	api: ApiHandler;
	sockets: SocketServer;
	/** Whether the secret was made for this process alone: sessions end when it stops. */
	ephemeralSecret: boolean;
	/**
	 * Finish what a crash left half-done, tidy old guests and remove
	 * Persistent Channels unused for 30 days. Call before serving; never as a
	 * candidate.
	 */
	start(): Promise<void>;
	/** Stop the daily tidy and the rooms' timers and voice lists, and close the database pool, if any. Once. */
	close(): Promise<void>;
	/** /healthz's checks for the live server: `database`, a query through the pool, when there is one. */
	checks: Record<string, () => Promise<boolean>>;
	/**
	 * A release candidate's checks (HOLLERKEY_CANDIDATE=1): `database`;
	 * `schema`, that every table this release reads is there to be read; and
	 * `rooms`, that every open Persistent Channel restores. All only read.
	 */
	candidateChecks: Record<string, () => Promise<boolean>>;
	/** The owner's counts (P6.2): the running rooms, the database's totals and the voice service's tally. */
	counts(): Promise<SiteCounts>;
}

export interface RuntimeOptions {
	/**
	 * Make the runtime of a release candidate: it never reads or makes the
	 * secret file, since it signs nothing and must leave the live server's
	 * state as it found it.
	 */
	candidate?: boolean;
}

export function createRuntime(env: Env = process.env, options: RuntimeOptions = {}): Runtime {
	const since = Date.now() / 1000;
	const loaded = options.candidate ? null : loadSecret(env);
	const secret = loaded ?? randomBytes(32);
	const url = env.DATABASE_URL || null;
	const pool = url ? createPool(url) : null;
	const db = pool ? createDatabase(pool) : null;
	const site = new Site({ secret, db });
	const allowedOrigins = originsFrom(env.HOLLERKEY_ALLOWED_ORIGINS);
	const voiceUrl = options.candidate ? null : env.HOLLERKEY_VOICE_URL || null;
	const voice = voiceUrl
		? new Voice({
				secret,
				link: httpVoiceLink(voiceUrl, voiceKey(secret)),
				// Blocks and speaking suspensions reach the voice service in each list (P2.5a).
				blocksOf: (guestId) => site.safety.blocksInvolving(guestId),
				silencedUntil: (_room, guestId) => site.safety.speakingSuspendedUntil(guestId, wallClock()),
				now: wallClock,
				log: consoleLog
			})
		: null;
	const store = db ? new DatabaseRoomStore(db) : new MemoryRoomStore();
	const rooms = new Rooms({
		store,
		guests: site.guests,
		voice,
		clock: site.clock,
		limiters: site.limiters
	});
	site.watch(rooms);
	let timer: ReturnType<typeof setInterval> | null = null;
	let closed = false;

	async function tidy(): Promise<void> {
		const { burned, forgotten } = await site.tidy();
		if (burned) console.log(`Finished burning ${burned} identities`);
		if (forgotten) console.log(`Removed ${forgotten} guests whose sessions had expired`);
		const expired = await rooms.tidy();
		if (expired) console.log(`Removed ${expired} channels unused for 30 days`);
	}

	const checks: Runtime['checks'] = {};
	const candidateChecks: Runtime['candidateChecks'] = {};
	if (db) {
		checks.database = async () => {
			await db.execute(sql`select 1`);
			return true;
		};
		candidateChecks.database = checks.database;
		candidateChecks.schema = async () => {
			await Promise.all([
				db.select().from(schema.guests).limit(0),
				db.select().from(schema.rooms).limit(0),
				db.select().from(schema.roomInvites).limit(0),
				db.select().from(schema.guestRelations).limit(0),
				db.select().from(schema.voiceReports).limit(0),
				db.select().from(schema.voiceSuspensions).limit(0)
			]);
			return true;
		};
		candidateChecks.rooms = async () => (await store.unreadable()) === 0;
	}

	return {
		site,
		rooms,
		api: createApi(site, { allowedOrigins, rooms }),
		sockets: createSocketServer(site, { allowedOrigins, rooms }),
		ephemeralSecret: loaded === null,
		checks,
		candidateChecks,
		async counts() {
			const [stored, voiceCounts] = await Promise.all([
				db ? storedCounts(db) : null,
				voiceUrl ? voiceTally(voiceUrl) : null
			]);
			return {
				since,
				now: Date.now() / 1000,
				rooms: rooms.tally(),
				stored,
				errors: errorCount(),
				voice: voiceCounts
			};
		},
		async start() {
			await tidy();
			timer = setInterval(() => {
				// The error's code alone: its message can carry the database's address.
				tidy().catch((error: unknown) =>
					console.error(
						`Tidying guests and channels failed (${(error as { code?: string } | null)?.code ?? 'no code'})`
					)
				);
			}, TIDY_MS);
			timer.unref();
		},
		async close() {
			if (closed) return;
			closed = true;
			if (timer) clearInterval(timer);
			rooms.stop();
			await pool?.end();
		}
	};
}
