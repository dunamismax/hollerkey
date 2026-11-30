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
import { createDatabase, createPool, schema } from '../db/pool.ts';
import { createApi, type ApiHandler } from './api.ts';
import type { Secret } from './auth.ts';
import { Site } from './site.ts';
import { createSocketServer, type SocketServer } from './socket.ts';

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
	api: ApiHandler;
	sockets: SocketServer;
	/** Whether the secret was made for this process alone: sessions end when it stops. */
	ephemeralSecret: boolean;
	/** Finish what a crash left half-done and tidy old guests. Call before serving; never as a candidate. */
	start(): Promise<void>;
	/** Stop the daily tidy and close the database pool, if any. */
	close(): Promise<void>;
	/** /healthz's checks for the live server: `database`, a query through the pool, when there is one. */
	checks: Record<string, () => Promise<boolean>>;
	/**
	 * A release candidate's checks (HOLLERKEY_CANDIDATE=1): `database`, and
	 * `schema`, that every table this release reads is there to be read. Both
	 * only read.
	 */
	candidateChecks: Record<string, () => Promise<boolean>>;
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
	const loaded = options.candidate ? null : loadSecret(env);
	const secret = loaded ?? randomBytes(32);
	const url = env.DATABASE_URL || null;
	const pool = url ? createPool(url) : null;
	const db = pool ? createDatabase(pool) : null;
	const site = new Site({ secret, db });
	const allowedOrigins = originsFrom(env.HOLLERKEY_ALLOWED_ORIGINS);
	let timer: ReturnType<typeof setInterval> | null = null;

	async function tidy(): Promise<void> {
		const { burned, forgotten } = await site.tidy();
		if (burned) console.log(`Finished burning ${burned} identities`);
		if (forgotten) console.log(`Removed ${forgotten} guests whose sessions had expired`);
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
	}

	return {
		site,
		api: createApi(site, { allowedOrigins }),
		sockets: createSocketServer(site, { allowedOrigins }),
		ephemeralSecret: loaded === null,
		checks,
		candidateChecks,
		async start() {
			await tidy();
			timer = setInterval(() => {
				// The error's code alone: its message can carry the database's address.
				tidy().catch((error: unknown) =>
					console.error(
						`Tidying guests failed (${(error as { code?: string } | null)?.code ?? 'no code'})`
					)
				);
			}, TIDY_MS);
			timer.unref();
		},
		async close() {
			if (timer) clearInterval(timer);
			await pool?.end();
		}
	};
}
