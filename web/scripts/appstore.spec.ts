// ios/appstore.mjs's own parts (P7.1): the token App Store Connect takes, and how values print.
// The API itself is checked by hand with `node ios/appstore.mjs status` (CONTRIBUTING.md).
import { generateKeyPairSync, verify } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

type AppStore = {
	jwt(claims: object, header: object, pem: string): string;
	shown(value: unknown): string;
};

// Plain Node outside the web package, so loaded by its path rather than type-checked here.
const script = pathToFileURL(path.resolve(import.meta.dirname, '../../ios/appstore.mjs')).href;
const { jwt, shown } = (await import(/* @vite-ignore */ script)) as AppStore;

describe('appstore.mjs', () => {
	it('signs an ES256 token that the key pair verifies', () => {
		const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
		const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
		const claims = { iss: 'issuer', iat: 1, exp: 1101, aud: 'appstoreconnect-v1' };
		const token = jwt(claims, { alg: 'ES256', kid: 'KEY', typ: 'JWT' }, pem);
		const [header, body, signature] = token.split('.');
		expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
			alg: 'ES256',
			kid: 'KEY',
			typ: 'JWT'
		});
		expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toEqual(claims);
		const raw = Buffer.from(signature, 'base64url');
		// r || s, 32 bytes each, as JWS wants, never DER.
		expect(raw.length).toBe(64);
		const key = { key: publicKey, dsaEncoding: 'ieee-p1363' as const };
		expect(verify('sha256', Buffer.from(`${header}.${body}`), key, raw)).toBe(true);
		expect(verify('sha256', Buffer.from(`${header}.x${body}`), key, raw)).toBe(false);
	});

	it('prints nothing as none and a list in brackets', () => {
		expect(shown(null)).toBe('none');
		expect(shown(undefined)).toBe('none');
		expect(shown(false)).toBe('false');
		expect(shown('NONE')).toBe('NONE');
		expect(shown([])).toBe('[]');
		expect(shown(['COMPLETE', 'UPLOAD_COMPLETE'])).toBe('[COMPLETE, UPLOAD_COMPLETE]');
	});
});
