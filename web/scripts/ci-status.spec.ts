// deploy/ci-status.mjs against a fake GitHub API (P1.0): whether a deploy may
// skip the suites CI has already run for a commit.
import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const script = path.resolve(import.meta.dirname, '../../deploy/ci-status.mjs');
const repo = '/repos/dunamismax/hollerkey';

type Job = { name: string; status?: string; conclusion: string | null };
type Commit = { sha: string; parent?: string; run?: { status: string; jobs: Job[] } };

const sha = (n: number) => n.toString(16).padStart(40, 'a');

let commits = new Map<string, Commit>();
let requests: string[] = [];
let server: Server;
let api = '';

function history(...list: Commit[]) {
	commits = new Map(list.map((commit) => [commit.sha, commit]));
}

function job(name: string, conclusion: string | null, status = 'completed'): Job {
	return { name, status, conclusion };
}

const passed = [job('changes', 'success'), job('quick', 'success'), job('e2e (webkit)', 'failure')];
const skippedText = [
	job('changes', 'success'),
	job('quick', 'skipped'),
	job('e2e (chromium)', 'skipped')
];

beforeAll(async () => {
	server = createServer((request, response) => {
		const url = new URL(request.url ?? '/', 'http://localhost');
		requests.push(url.pathname);
		const send = (status: number, body: unknown) => {
			response.writeHead(status, { 'content-type': 'application/json' });
			response.end(JSON.stringify(body));
		};
		const ids = [...commits.values()];
		if (url.pathname === `${repo}/actions/runs`) {
			const commit = commits.get(url.searchParams.get('head_sha') ?? '');
			const runs = commit?.run
				? [
						{
							id: ids.indexOf(commit) + 1,
							path: '.github/workflows/test.yml',
							status: commit.run.status,
							created_at: '2026-11-30T00:00:00Z',
							html_url: `run-${commit.sha.slice(0, 4)}`
						}
					]
				: [];
			return send(200, { workflow_runs: runs });
		}
		const jobs = url.pathname.match(/\/actions\/runs\/(\d+)\/jobs$/);
		if (jobs) return send(200, { jobs: ids[Number(jobs[1]) - 1]?.run?.jobs ?? [] });
		const commit = url.pathname.match(/\/commits\/([0-9a-f]{40})$/);
		if (commit) {
			const found = commits.get(commit[1]);
			if (!found) return send(404, {});
			return send(200, { parents: found.parent ? [{ sha: found.parent }] : [] });
		}
		send(404, {});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function check(commit: string, env: Record<string, string> = {}) {
	requests = [];
	return new Promise<{ code: number; out: string }>((resolve) => {
		execFile(
			process.execPath,
			[script, commit],
			{ env: { PATH: process.env.PATH ?? '', HOLLERKEY_CI_API: api, ...env } },
			(error, stdout) => resolve({ code: error ? Number(error.code ?? 1) : 0, out: stdout.trim() })
		);
	});
}

describe('ci-status.mjs', () => {
	it('passes when changes and quick passed, whatever the browsers did', async () => {
		history({ sha: sha(1), run: { status: 'completed', jobs: passed } });
		const { code, out } = await check(sha(1));
		expect(out).toMatch(/^CI passed: .*changes, quick passed/);
		expect(code).toBe(0);
	});

	it('does not pass while quick is still running or after it failed', async () => {
		history(
			{
				sha: sha(1),
				run: {
					status: 'in_progress',
					jobs: [job('changes', 'success'), job('quick', null, 'in_progress')]
				}
			},
			{
				sha: sha(2),
				run: { status: 'completed', jobs: [job('changes', 'success'), job('quick', 'failure')] }
			}
		);
		expect(await check(sha(1))).toEqual({
			code: 1,
			out: expect.stringMatching(/quick still running/)
		});
		expect(await check(sha(2))).toEqual({
			code: 1,
			out: expect.stringMatching(/'quick' ended failure/)
		});
	});

	it('does not pass without a run, or for a malformed commit', async () => {
		history({ sha: sha(1) });
		expect(await check(sha(1))).toEqual({
			code: 1,
			out: expect.stringMatching(/no .* run on main/)
		});
		expect((await check('main')).code).toBe(2);
	});

	it('takes a skipped quick job from the nearest earlier run, through commits without one', async () => {
		history(
			{ sha: sha(3), parent: sha(2), run: { status: 'completed', jobs: skippedText } },
			{ sha: sha(2), parent: sha(1) },
			{ sha: sha(1), run: { status: 'completed', jobs: passed } }
		);
		const { code, out } = await check(sha(3));
		expect(out).toMatch(/^CI passed: .*quick skipped, and the code they test passed earlier/);
		expect(out).toContain(`for ${sha(1).slice(0, 12)}`);
		expect(code).toBe(0);
	});

	it('follows a chain of skipped runs, and fails when the earlier code failed', async () => {
		history(
			{ sha: sha(3), parent: sha(2), run: { status: 'completed', jobs: skippedText } },
			{ sha: sha(2), parent: sha(1), run: { status: 'completed', jobs: skippedText } },
			{
				sha: sha(1),
				run: { status: 'completed', jobs: [job('changes', 'success'), job('quick', 'failure')] }
			}
		);
		expect(await check(sha(3))).toEqual({
			code: 1,
			out: expect.stringMatching(/^CI not passed: .*'quick' ended failure/)
		});
	});

	it('never counts a skip the changes job did not decide', async () => {
		history({
			sha: sha(2),
			parent: sha(1),
			run: { status: 'completed', jobs: [job('changes', 'failure'), job('quick', 'skipped')] }
		});
		const { code, out } = await check(sha(2));
		expect(out).toMatch(/'changes' ended failure|without a passing 'changes'/);
		expect(code).toBe(1);
		expect(requests.some((request) => request.includes('/commits/'))).toBe(false);
	});

	it('gives up after a few parents with no passing run', async () => {
		const chain = Array.from({ length: 8 }, (_, i) => ({
			sha: sha(i + 1),
			parent: i > 0 ? sha(i) : undefined,
			run: i === 7 ? { status: 'completed', jobs: skippedText } : undefined
		}));
		history(...chain);
		expect(await check(sha(8))).toEqual({
			code: 1,
			out: expect.stringMatching(/within 5 parents/)
		});
	});

	it('answers 1 when GitHub cannot be read', async () => {
		const { code, out } = await check(sha(1), { HOLLERKEY_CI_API: 'http://127.0.0.1:9' });
		expect(out).toMatch(/^CI not read/);
		expect(code).toBe(1);
	});
});
