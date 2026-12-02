#!/usr/bin/env node
// Has GitHub's CI passed for a commit? (P0.4, ported from RiverMind Poker)
//
//     node deploy/ci-status.mjs COMMIT
//
// Prints one line saying what it found and exits 0 when CI passed COMMIT,
// pushed to `main`, in the Test workflow (.github/workflows/test.yml): its
// `changes` job, which reads the push's diff, and its `quick` job, which runs
// what deploy/update.sh would otherwise run again on this host (check, lint,
// Vitest with the database tests, the build). The browser jobs (`e2e (…)`),
// `voice` and the app's jobs test what a deploy does not repeat, so they do not
// decide whether the host's suites run (P1.0).
//
// A required job skipped by the `changes` job (a push that changed only text,
// or only the app) counts as passed when the nearest earlier commit on main
// with a Test run passed: the code is the same, so its verdict carries over.
// Up to MAX_HOPS parents are followed.
//
// Exits 1 when CI has not passed: a job failed or was cancelled, the run is
// queued or still running, there is no run for the commit, or GitHub could not
// be read (no network, an API error, a rate limit). update.sh then runs the
// suites as before, so an answer of 1 is always the safe one.
//
// The repository is public, so no token is needed, but GitHub allows an
// address 60 requests an hour without one: a check makes two, three more for
// each parent a skipped job sends it to, and a wait one more every 90 seconds
// once the run is known. GITHUB_TOKEN, when set, is sent and raises that
// limit. HOLLERKEY_CI_API names another API root (to simulate GitHub being
// away), HOLLERKEY_CI_JOBS other required jobs (space-separated), and
// HOLLERKEY_CI_WAIT a number of seconds to wait for a run that is still going
// before answering.
//
// Plain JavaScript with no packages, so ubuntu-vm runs it with node-26 before
// anything is installed. Ported from the Python script it replaces, as
// RiverMind Poker did (d3122b9); web/scripts/ci-status.spec.ts tests it
// against a fake GitHub API.

import { pathToFileURL } from 'node:url';

export const REPOSITORY = 'dunamismax/hollerkey';
export const WORKFLOW = '.github/workflows/test.yml';
export const REQUIRED = ['changes', 'quick'];
// The job that decides which others run; never itself skipped.
const CHANGES = 'changes';
export const POLL_SECONDS = 90;
const MAX_HOPS = 5;

/** GitHub could not be read. */
export class Unreadable extends Error {}

const quote = (name) => `'${name}'`;

async function get(api, path, env) {
	const headers = {
		Accept: 'application/vnd.github+json',
		'User-Agent': 'hollerkey-deploy',
		'X-GitHub-Api-Version': '2022-11-28'
	};
	if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
	let response;
	try {
		response = await fetch(`${api}/repos/${REPOSITORY}/${path}`, {
			headers,
			signal: AbortSignal.timeout(15_000)
		});
	} catch (error) {
		const reason = error?.cause?.code ?? error?.cause?.message ?? error?.message ?? error;
		throw new Unreadable(`GitHub's API could not be reached (${reason})`);
	}
	if (!response.ok) {
		const limited = response.headers.get('X-RateLimit-Remaining') === '0';
		throw new Unreadable(
			`GitHub's API answered ${response.status}` + (limited ? ' (its rate limit is used up)' : '')
		);
	}
	try {
		return await response.json();
	} catch {
		throw new Unreadable("GitHub's API answered with something other than JSON");
	}
}

/** The newest Test run for `commit`'s push to main, or null. */
async function findRun(api, commit, env) {
	const runs = await get(api, `actions/runs?head_sha=${commit}&branch=main&event=push&per_page=20`, env);
	// A re-run keeps its id and counts attempts; two runs for one push are rare,
	// and the newest decides.
	let best = null;
	for (const run of runs?.workflow_runs ?? []) {
		if (run?.path !== WORKFLOW) continue;
		const key = [run.created_at ?? '', run.run_attempt ?? 0];
		if (best === null || key[0] > best.key[0] || (key[0] === best.key[0] && key[1] > best.key[1])) {
			best = { key, run };
		}
	}
	return best?.run ?? null;
}

/**
 * [true, why, run] passed; [false, …] failed for good; [null, …] not decided
 * yet; ['skipped', …] passed or skipped, with at least one skipped.
 */
export async function status(api, commit, required, env, run = null) {
	run = run ?? (await findRun(api, commit, env));
	if (run === null) return [null, `no ${WORKFLOW} run on main for ${commit.slice(0, 12)} yet`, null];
	const url = run.html_url ?? `run ${run.id}`;
	const jobs = (await get(api, `actions/runs/${run.id}/jobs?filter=latest&per_page=100`, env))?.jobs ?? [];
	const byName = new Map(jobs.map((job) => [job?.name, job]));
	const waiting = [];
	const skipped = [];
	for (const name of required) {
		const job = byName.get(name);
		if (job === undefined) {
			if (run.status === 'completed') return [false, `${url} has no ${quote(name)} job`, run];
			waiting.push(name);
		} else if (job.status !== 'completed') {
			waiting.push(name);
		} else if (job.conclusion === 'skipped' && name !== CHANGES) {
			skipped.push(name);
		} else if (job.conclusion !== 'success') {
			return [false, `${url}: job ${quote(name)} ended ${job.conclusion}`, run];
		}
	}
	if (waiting.length) return [null, `${url}: ${waiting.join(', ')} still running`, run];
	if (skipped.length) {
		// Only the changes job skips the others, and only once it has passed.
		if (byName.get(CHANGES)?.conclusion !== 'success') {
			return [false, `${url}: ${skipped.join(', ')} skipped without a passing ${quote(CHANGES)} job`, run];
		}
		return ['skipped', `${url}: ${skipped.join(', ')} skipped`, run];
	}
	return [true, `${url}: ${required.join(', ')} passed`, run];
}

/**
 * The verdict of the nearest earlier commit with a Test run, for a run whose
 * required jobs were skipped because nothing they test changed.
 */
async function inherited(api, commit, required, env) {
	for (let hop = 0; hop < MAX_HOPS; hop++) {
		const parents = (await get(api, `commits/${commit}`, env))?.parents ?? [];
		if (!parents.length) return [false, `${commit.slice(0, 12)} has no parent to take a verdict from`];
		commit = parents[0].sha;
		if ((await findRun(api, commit, env)) === null) continue;
		const [passed, why] = await status(api, commit, required, env);
		if (passed === 'skipped') continue;
		return [passed, `${why} (for ${commit.slice(0, 12)})`];
	}
	return [false, `no passing Test run within ${MAX_HOPS} parents`];
}

const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** The command: resolves to the exit code; `out` and `err` take one line each. */
export async function main(
	argv,
	{ env = process.env, out = console.log, err = console.error, pollSeconds = POLL_SECONDS } = {}
) {
	if (argv.length !== 1 || !/^[0-9a-f]{40}$/.test(argv[0])) {
		err('usage: ci-status.mjs FULL_COMMIT_SHA');
		return 2;
	}
	const commit = argv[0];
	const api = (env.HOLLERKEY_CI_API ?? 'https://api.github.com').replace(/\/+$/, '');
	const named = (env.HOLLERKEY_CI_JOBS ?? REQUIRED.join(' ')).split(/\s+/).filter(Boolean);
	const required = named.length ? named : REQUIRED;
	const wait = Math.max(0, Number.parseInt(env.HOLLERKEY_CI_WAIT ?? '0', 10) || 0);
	const deadline = performance.now() / 1000 + wait;
	let run = null;
	let passed;
	let why;
	try {
		for (;;) {
			// Once the run is known, only its jobs are asked for again.
			[passed, why, run] = await status(api, commit, required, env, run);
			if (passed !== null || performance.now() / 1000 + pollSeconds > deadline) break;
			await sleep(pollSeconds);
		}
		if (passed === 'skipped') {
			const [earlier, earlierWhy] = await inherited(api, commit, required, env);
			why = earlier ? `${why}, and the code they test passed earlier: ${earlierWhy}` : `${why}, and ${earlierWhy}`;
			passed = Boolean(earlier);
		}
	} catch (error) {
		if (!(error instanceof Unreadable)) throw error;
		out(`CI not read: ${error.message}`);
		return 1;
	}
	out(passed ? `CI passed: ${why}` : `CI not passed: ${why}`);
	return passed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	process.exitCode = await main(process.argv.slice(2));
}
