import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRuntime, loadSecret, originsFrom } from './runtime.ts';

const folders: string[] = [];
function folder(): string {
	const made = mkdtempSync(join(tmpdir(), 'hollerkey-secret-'));
	folders.push(made);
	return made;
}

afterEach(() => {
	while (folders.length) rmSync(folders.pop()!, { recursive: true, force: true });
});

describe('loadSecret', () => {
	it('reads the secret from the environment', () => {
		const secret = loadSecret({ HOLLERKEY_SECRET: 'a secret from the environment' });
		expect(Buffer.from(secret!).toString()).toBe('a secret from the environment');
	});

	it('makes a secret file only its owner can read, and reads the same one again', () => {
		const file = join(folder(), 'state', 'secret');
		const first = loadSecret({ HOLLERKEY_SECRET_FILE: file })!;
		expect(Buffer.from(first).toString()).toMatch(/^[0-9a-f]{64}$/);
		expect(statSync(file).mode & 0o777).toBe(0o600);
		expect(readFileSync(file, 'utf8')).toBe(`${Buffer.from(first).toString()}\n`);
		expect(loadSecret({ HOLLERKEY_SECRET_FILE: file })).toEqual(first);
	});

	it('refuses a secret short enough to guess', () => {
		expect(() => loadSecret({ HOLLERKEY_SECRET: 'short' })).toThrow(/shorter than 16/);
		const file = join(folder(), 'secret');
		writeFileSync(file, 'short\n');
		expect(() => loadSecret({ HOLLERKEY_SECRET_FILE: file })).toThrow(/shorter than 16/);
	});

	it('is left alone by a release candidate, which signs nothing', async () => {
		const file = join(folder(), 'state', 'secret');
		const candidate = createRuntime({ HOLLERKEY_SECRET_FILE: file }, { candidate: true });
		expect(existsSync(file)).toBe(false);
		expect(candidate.ephemeralSecret).toBe(true);
		await candidate.close();
	});

	it('is null when no secret is named', () => {
		expect(loadSecret({})).toBeNull();
	});
});

describe('originsFrom', () => {
	it('reads origins separated by commas', () => {
		expect(originsFrom(' https://a.example , https://b.example,, ')).toEqual([
			'https://a.example',
			'https://b.example'
		]);
		expect(originsFrom(undefined)).toEqual([]);
	});
});

describe('a runtime without a database', () => {
	it('serves from memory with a secret of its own, and has nothing to check', async () => {
		const runtime = createRuntime({});
		expect(runtime.ephemeralSecret).toBe(true);
		expect(runtime.checks).toEqual({});
		expect(runtime.candidateChecks).toEqual({});
		await runtime.start();
		const response = await runtime.api(
			new Request('http://127.0.0.1:8000/api/session', {
				method: 'POST',
				headers: { host: '127.0.0.1:8000' }
			}),
			{ peer: '127.0.0.1' }
		);
		expect(response.status).toBe(200);
		await runtime.close();
	});

	it('keeps the secret it was given, and allows the origins named', async () => {
		const runtime = createRuntime({
			HOLLERKEY_SECRET: 'a secret from the environment',
			HOLLERKEY_ALLOWED_ORIGINS: 'https://radio.example.org'
		});
		expect(runtime.ephemeralSecret).toBe(false);
		expect(Buffer.from(runtime.site.secret).toString()).toBe('a secret from the environment');
		expect(runtime.sockets.allowed('https://radio.example.org', 'hollerkey.com')).toBe(true);
		expect(runtime.sockets.allowed('https://example.com', 'hollerkey.com')).toBe(false);
		await runtime.close();
	});
});
