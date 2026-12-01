/**
 * Vitest's `db` project, set up once per run: a template database
 * migrated once, from which each worker clones a database of its own
 * (`vitest-worker.ts`), so the database tests run in parallel. Afterwards the
 * run's databases are dropped, with any left by a run whose process has gone.
 */
import type { TestProject } from 'vitest/node';
import { migrate } from './migrate.ts';
import { createTemplate, dropRunDatabases, runDatabases, testDatabaseUrl } from './testing.ts';

declare module 'vitest' {
	export interface ProvidedContext {
		hollerkeyRun: { base: string; prefix: string; template: string } | null;
	}
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as { code?: string }).code === 'EPERM';
	}
}

/**
 * Clears away runs' databases; one that cannot be dropped (another role still connected
 * after `retryRefused`'s waits) is said and left for the next run, which drops a dead
 * run's databases, rather than failing a run whose tests passed.
 */
async function tidy(work: () => Promise<unknown>): Promise<void> {
	try {
		await work();
	} catch (error) {
		const code = (error as { code?: string }).code ?? (error as Error).name;
		console.warn(`a test database was left for the next run to drop (${code})`);
	}
}

export default async function setup(project: TestProject): Promise<(() => Promise<void>) | void> {
	const base = testDatabaseUrl();
	if (!base) {
		project.provide('hollerkeyRun', null);
		return;
	}
	const run = runDatabases(base, process.pid);
	await tidy(() => dropRunDatabases(base, null, alive));
	await migrate(await createTemplate(run));
	project.provide('hollerkeyRun', run);
	return async () => {
		await tidy(() => dropRunDatabases(base, run, alive));
	};
}
