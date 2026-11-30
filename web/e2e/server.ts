// Runs the site as the browser tests see it: the built Node server
// (`node build/start.js`) serving the pages, the API and the sockets itself,
// as the live site does. Guests live in memory; the one server the database
// tests share (e2e/database-setup.ts) keeps them in the disposable test database.

import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';

const WEB = resolve(import.meta.dirname, '..');

/** One child process, started in its own group so a kill reaches everything under it. */
export class Child {
	#process: ChildProcess | null = null;
	#output = '';

	constructor(
		readonly name: string,
		readonly ready: string,
		readonly command: string,
		readonly args: string[],
		readonly cwd: string,
		readonly env: NodeJS.ProcessEnv
	) {}

	async start(): Promise<void> {
		const child = spawn(this.command, this.args, {
			cwd: this.cwd,
			stdio: ['ignore', 'pipe', 'pipe'],
			detached: true,
			env: this.env
		});
		this.#process = child;
		this.#output = '';
		child.stdout?.on('data', (chunk) => (this.#output += chunk));
		child.stderr?.on('data', (chunk) => (this.#output += chunk));
		const deadline = Date.now() + 60_000;
		while (Date.now() < deadline) {
			if (child.exitCode !== null) break;
			try {
				if ((await fetch(this.ready)).ok) return;
			} catch {
				// not listening yet
			}
			await new Promise((r) => setTimeout(r, 250));
		}
		throw new Error(`${this.name} did not start (${this.ready}):\n${this.#output}`);
	}

	/** What the process has printed, both streams, since it last started. */
	get output(): string {
		return this.#output;
	}

	/** Kill the process outright (no graceful shutdown), as a crash would. */
	async stop(): Promise<void> {
		const child = this.#process;
		this.#process = null;
		if (!child || child.exitCode !== null) return;
		const exited = new Promise((r) => child.once('exit', r));
		process.kill(-child.pid!, 'SIGKILL');
		await exited;
		const deadline = Date.now() + 10_000;
		while (Date.now() < deadline) {
			try {
				await fetch(this.ready);
			} catch {
				return;
			}
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`${this.name} is still answering after being killed`);
	}
}

/** The secret the test servers sign sessions with, so one's cookie opens on another, as across a deploy. */
export const TEST_SECRET = 'the browser tests of the room server';

export interface SiteOptions {
	/**
	 * A disposable, migrated database for the server to keep its guests in.
	 * Without one, everything lives in memory.
	 */
	databaseUrl?: string;
	/** Run as a release candidate (HOLLERKEY_CANDIDATE=1): checks only, no API and no rooms. */
	candidate?: boolean;
	/** More of the server's environment, such as HOLLERKEY_APPLE_APP_IDS. */
	env?: NodeJS.ProcessEnv;
}

export class SiteServer {
	/** The site's origin: the Node server. */
	readonly url: string;
	readonly #web: Child;

	constructor(
		readonly port: number,
		{ databaseUrl = '', candidate = false, env = {} }: SiteOptions = {}
	) {
		this.url = `http://127.0.0.1:${port}`;
		this.#web = new Child(
			'the Node server',
			`${this.url}/healthz`,
			process.execPath,
			['build/start.js'],
			WEB,
			{
				...process.env,
				HOST: '127.0.0.1',
				PORT: String(port),
				ORIGIN: this.url,
				HOLLERKEY_SECRET: TEST_SECRET,
				// Never a developer's database: only one a test names, and otherwise memory.
				DATABASE_URL: databaseUrl,
				HOLLERKEY_CANDIDATE: candidate ? '1' : '',
				...env
			}
		);
	}

	async start(): Promise<void> {
		await this.#web.start();
	}

	async stop(): Promise<void> {
		await this.#web.stop();
	}

	async restart(): Promise<void> {
		await this.stop();
		await this.start();
	}
}
