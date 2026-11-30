import { describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import {
	createApi,
	NO_SESSION_MESSAGE,
	OTHER_SITE_MESSAGE,
	parseCookies,
	TOO_MANY_MESSAGE,
	type ApiHandler
} from './api.ts';
import { issueSession, publicRef, readSession, RENEW_AFTER_SECONDS } from './auth.ts';
import { cleanCallsign } from './callsigns.ts';
import { DEFAULT_LIMITS, UNLIMITED, type Limits } from './limits.ts';
import { Site } from './site.ts';

const secret = Buffer.from('a secret for the api tests');
const HOST = 'hollerkey.test';
const ORIGIN = `https://${HOST}`;

/** A site on a clock the test moves, and its API. */
function setup(limits: Readonly<Limits> = UNLIMITED) {
	const time = { now: 1_800_000_000 };
	const site = new Site({
		secret,
		limits: { ...limits, clock: () => time.now },
		clock: () => time.now
	});
	return { site, api: createApi(site), time };
}

interface Sent {
	method?: string;
	cookie?: string | null;
	origin?: string | null;
	body?: unknown;
	peer?: string;
	headers?: Record<string, string>;
	url?: string;
}

/** Send one request as a page of the site would, unless told otherwise. */
async function send(api: ApiHandler, path: string, sent: Sent = {}): Promise<Response> {
	const method = sent.method ?? 'GET';
	const headers = new Headers({ host: HOST, ...sent.headers });
	const origin = sent.origin === undefined ? (method === 'GET' ? null : ORIGIN) : sent.origin;
	if (origin !== null) headers.set('origin', origin);
	if (sent.cookie) headers.set('cookie', `hk_session=${sent.cookie}`);
	const body =
		sent.body === undefined
			? null
			: typeof sent.body === 'string'
				? sent.body
				: JSON.stringify(sent.body);
	return api(new Request(`${sent.url ?? ORIGIN}${path}`, { method, headers, body }), {
		peer: sent.peer ?? '203.0.113.7'
	});
}

/** The session cookie a response sets, or null. */
function cookieOf(response: Response): { value: string; attributes: string[] } | null {
	const header = response.headers.getSetCookie()[0];
	if (!header) return null;
	const [pair, ...attributes] = header.split('; ');
	expect(pair.startsWith('hk_session=')).toBe(true);
	return { value: pair.slice('hk_session='.length), attributes };
}

/** A new guest: their session cookie and what the server said of them. */
async function visit(api: ApiHandler, sent: Sent = {}) {
	const response = await send(api, '/api/session', { method: 'POST', ...sent });
	expect(response.status).toBe(200);
	const guest = (await response.json()) as p.SessionResponse;
	return { guest, cookie: cookieOf(response)!.value };
}

describe('GET /api/config', () => {
	it('says what a client needs before anything else', async () => {
		const { api } = setup();
		const response = await send(api, '/api/config');
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		const config: p.ConfigResponse = await response.json();
		expect(config).toEqual({ protocol: 1, callsign_min: 2, callsign_max: 24, oldest_app_build: 1 });
	});
});

describe('POST /api/session', () => {
	it('makes a guest on the first visit, with a signed cookie', async () => {
		const { api, site, time } = setup();
		const response = await send(api, '/api/session', { method: 'POST' });
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		const guest: p.SessionResponse = await response.json();
		expect(guest.created).toBe(true);
		expect(cleanCallsign(guest.callsign)).toBe(guest.callsign);

		const cookie = cookieOf(response)!;
		expect([...cookie.attributes].sort()).toEqual(
			['HttpOnly', 'Max-Age=15552000', 'Path=/', 'SameSite=Lax', 'Secure'].sort()
		);
		const session = readSession(secret, cookie.value, time.now)!;
		expect(session.issued).toBe(time.now);
		// The guest's id stays in the cookie: the body names them by reference alone.
		expect(guest.ref).toBe(publicRef(session.guestId));
		expect(JSON.stringify(guest)).not.toContain(session.guestId);
		expect(Object.keys(guest).sort()).toEqual(['callsign', 'created', 'ref']);
		expect(site.counts.snapshot().guest_made).toEqual({ site: 1, ios: 0 });
	});

	it('knows a returning guest, and renews a cookie a day old', async () => {
		const { api, time } = setup();
		const { guest, cookie } = await visit(api);
		const again = await send(api, '/api/session', { method: 'POST', cookie });
		expect(await again.json()).toEqual({ ...guest, created: false });
		expect(cookieOf(again)).toBeNull();

		time.now += RENEW_AFTER_SECONDS + 1;
		const later = await send(api, '/api/session', { method: 'POST', cookie });
		expect(await later.json()).toEqual({ ...guest, created: false });
		const renewed = cookieOf(later)!.value;
		expect(renewed).not.toBe(cookie);
		expect(readSession(secret, renewed, time.now)).toEqual({
			guestId: readSession(secret, cookie, time.now)!.guestId,
			issued: time.now
		});
	});

	it('makes a new guest for a cookie that is forged, expired or names nobody', async () => {
		const { api, time } = setup();
		const { guest, cookie } = await visit(api);
		const forged = issueSession(Buffer.from('another secret'), 'g_0123456789abcdef', time.now);
		const nobody = issueSession(secret, 'g_0123456789abcdef', time.now);
		for (const bad of [forged, nobody, 'nonsense', `${cookie}x`]) {
			const other = await visit(api, { cookie: bad });
			expect(other.guest.created).toBe(true);
			expect(other.guest.ref).not.toBe(guest.ref);
		}
		time.now += 181 * 24 * 3600;
		expect((await visit(api, { cookie })).guest.created).toBe(true);
	});

	it('sets a cookie without Secure only on plain HTTP on this machine', async () => {
		const { api } = setup();
		const local = await send(api, '/api/session', {
			method: 'POST',
			url: 'http://127.0.0.1:8000',
			origin: 'http://127.0.0.1:8000',
			headers: { host: '127.0.0.1:8000' }
		});
		expect(cookieOf(local)!.attributes).not.toContain('Secure');
		const plain = await send(api, '/api/session', { method: 'POST', url: `http://${HOST}` });
		expect(cookieOf(plain)!.attributes).toContain('Secure');
	});

	it('counts the app apart from the site', async () => {
		const { api, site } = setup();
		await visit(api, { origin: null, headers: { 'hollerkey-client': 'ios/12' } });
		await visit(api);
		expect(site.counts.snapshot()).toMatchObject({
			guest_made: { site: 1, ios: 1 },
			session: { site: 1, ios: 1 }
		});
	});
});

describe('requests from elsewhere', () => {
	it('refuses unsafe requests from pages of other sites', async () => {
		const { api } = setup();
		const { cookie } = await visit(api);
		for (const origin of ['https://example.com', 'null', `http://${HOST}.example.com`]) {
			for (const [method, path] of [
				['POST', '/api/session'],
				['PATCH', '/api/guest'],
				['DELETE', '/api/guest']
			]) {
				const response = await send(api, path, {
					method,
					origin,
					cookie,
					body: { callsign: null }
				});
				expect(response.status, `${method} ${path} from ${origin}`).toBe(403);
				expect(await response.json()).toEqual({ detail: OTHER_SITE_MESSAGE });
				expect(response.headers.getSetCookie()).toEqual([]);
			}
		}
		// Nothing was burned or renamed on another site's say-so.
		expect((await send(api, '/api/session', { method: 'POST', cookie })).status).toBe(200);
	});

	it('serves a client that sends no Origin, as the app does', async () => {
		const { api } = setup();
		const { cookie } = await visit(api, { origin: null });
		const renamed = await send(api, '/api/guest', {
			method: 'PATCH',
			origin: null,
			cookie,
			body: { callsign: 'Night Owl' }
		});
		expect(renamed.status).toBe(200);
	});

	it('serves an origin the server was told to allow', async () => {
		const site = new Site({ secret, limits: UNLIMITED });
		const api = createApi(site, { allowedOrigins: ['https://radio.example.org/'] });
		const allowed = await send(api, '/api/session', {
			method: 'POST',
			origin: 'https://radio.example.org'
		});
		expect(allowed.status).toBe(200);
		const other = await send(api, '/api/session', {
			method: 'POST',
			origin: 'https://other.example.org'
		});
		expect(other.status).toBe(403);
	});
});

describe('PATCH /api/guest', () => {
	it('takes the callsign typed, cleaned, or a new random one', async () => {
		const { api } = setup();
		const { guest, cookie } = await visit(api);
		const typed = await send(api, '/api/guest', {
			method: 'PATCH',
			cookie,
			body: { callsign: '  Night   Owl ' }
		});
		expect(typed.status).toBe(200);
		expect(await typed.json()).toEqual({ ref: guest.ref, callsign: 'Night Owl' });
		const random = await send(api, '/api/guest', {
			method: 'PATCH',
			cookie,
			body: { callsign: null }
		});
		const drawn = ((await random.json()) as p.GuestResponse).callsign;
		expect(drawn).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ [1-9][0-9]$/);
		const seen = await send(api, '/api/session', { method: 'POST', cookie });
		expect(await seen.json()).toEqual({ ref: guest.ref, callsign: drawn, created: false });
	});

	it('refuses a callsign that may not be used, and changes nothing', async () => {
		const { api } = setup();
		const { guest, cookie } = await visit(api);
		for (const callsign of ['', 'x', 'A'.repeat(25), 'Host', 'sh1t', 'a\u0000b', '<b>hi</b>']) {
			const response = await send(api, '/api/guest', {
				method: 'PATCH',
				cookie,
				body: { callsign }
			});
			expect(response.status, JSON.stringify(callsign)).toBe(400);
			expect(((await response.json()) as p.HttpError).detail).toMatch(
				/^That callsign cannot be used/
			);
		}
		const seen = await send(api, '/api/session', { method: 'POST', cookie });
		expect(((await seen.json()) as p.SessionResponse).callsign).toBe(guest.callsign);
	});

	it('refuses a body that is not the request', async () => {
		const { api } = setup();
		const { cookie } = await visit(api);
		const cases: [unknown, string][] = [
			[undefined, 'Invalid request: body: is required'],
			['{', 'Invalid request: body: must be JSON'],
			[{}, 'Invalid request: callsign: is required'],
			[{ callsign: 7 }, 'Invalid request: callsign: must be a string'],
			[{ callsign: 'Owl', admin: true }, 'Invalid request: admin: is not a field'],
			[{ callsign: 'x'.repeat(97) }, 'Invalid request: callsign: must have at most 96 characters']
		];
		for (const [body, detail] of cases) {
			const response = await send(api, '/api/guest', { method: 'PATCH', cookie, body });
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ detail });
		}
	});

	it('needs a session', async () => {
		const { api } = setup();
		const response = await send(api, '/api/guest', { method: 'PATCH', body: { callsign: 'Owl' } });
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ detail: NO_SESSION_MESSAGE });
	});
});

describe('DELETE /api/guest', () => {
	it('burns the identity: the cookie is cleared and opens nothing again', async () => {
		const { api, site } = setup();
		const { guest, cookie } = await visit(api);
		const kept = await visit(api);
		const burned = await send(api, '/api/guest', { method: 'DELETE', cookie });
		expect(burned.status).toBe(204);
		expect(await burned.text()).toBe('');
		expect(burned.headers.get('cache-control')).toBe('no-store');
		const cleared = cookieOf(burned)!;
		expect(cleared.value).toBe('');
		expect([...cleared.attributes].sort()).toEqual(
			['HttpOnly', 'Max-Age=0', 'Path=/', 'SameSite=Lax', 'Secure'].sort()
		);
		expect(site.counts.snapshot().guest_burned).toEqual({ site: 1, ios: 0 });

		// The old cookie is still a genuine signature, and names nobody.
		for (const method of ['PATCH', 'DELETE']) {
			const response = await send(api, '/api/guest', { method, cookie, body: { callsign: 'Owl' } });
			expect(response.status).toBe(401);
		}
		const next = await visit(api, { cookie });
		expect(next.guest.created).toBe(true);
		expect(next.guest.ref).not.toBe(guest.ref);
		// Nobody else was touched.
		const other = await send(api, '/api/session', { method: 'POST', cookie: kept.cookie });
		expect(await other.json()).toEqual({ ...kept.guest, created: false });
	});

	it('needs a session', async () => {
		const { api } = setup();
		expect((await send(api, '/api/guest', { method: 'DELETE' })).status).toBe(401);
	});
});

describe('rate limits', () => {
	it('limit unsafe requests per guest, and say when to come back', async () => {
		const { api, time } = setup({ ...DEFAULT_LIMITS, httpRate: 1, httpBurst: 3 });
		const { cookie } = await visit(api);
		const other = await visit(api, { peer: '198.51.100.1' });
		const statuses: number[] = [];
		for (let i = 0; i < 4; i++) {
			statuses.push((await send(api, '/api/session', { method: 'POST', cookie })).status);
		}
		expect(statuses).toEqual([200, 200, 200, 429]);
		const refused = await send(api, '/api/guest', {
			method: 'PATCH',
			cookie,
			body: { callsign: 'Owl' }
		});
		expect(refused.status).toBe(429);
		expect(await refused.json()).toEqual({ detail: TOO_MANY_MESSAGE });
		expect(refused.headers.get('retry-after')).toBe('1');
		// Reads are not counted, and another guest has a bucket of their own.
		expect((await send(api, '/api/config', { cookie })).status).toBe(200);
		expect((await send(api, '/api/session', { method: 'POST', cookie: other.cookie })).status).toBe(
			200
		);
		time.now += 1;
		expect((await send(api, '/api/session', { method: 'POST', cookie })).status).toBe(200);
	});

	it('limit new guests per network: an IPv4 address, or an IPv6 /64', async () => {
		const { api } = setup({ ...DEFAULT_LIMITS, newGuestRate: 0.001, newGuestBurst: 2 });
		const from = (peer: string, forwarded?: string) =>
			send(api, '/api/session', {
				method: 'POST',
				peer,
				headers: forwarded ? { 'x-forwarded-for': forwarded } : {}
			}).then((response) => response.status);
		// Addresses of one /64, as one phone uses, share a limit.
		expect(await from('2001:db8:0:1::1')).toBe(200);
		expect(await from('2001:db8:0:1:aaaa::2')).toBe(200);
		expect(await from('2001:db8:0:1:bbbb::3')).toBe(429);
		expect(await from('2001:db8:0:2::1')).toBe(200);
		// Behind Caddy on this machine, the network is the forwarded client's.
		expect(await from('127.0.0.1', '203.0.113.7')).toBe(200);
		expect(await from('127.0.0.1', '10.0.0.1, 203.0.113.7')).toBe(200);
		expect(await from('127.0.0.1', '203.0.113.7')).toBe(429);
		expect(await from('127.0.0.1', '203.0.113.8')).toBe(200);
		// A direct client cannot name another network to dodge its own limit.
		expect(await from('198.51.100.9', '192.0.2.1')).toBe(200);
		expect(await from('198.51.100.9', '192.0.2.2')).toBe(200);
		expect(await from('198.51.100.9', '192.0.2.3')).toBe(429);
	});

	it('count a guest made for the cookie of a burned identity too', async () => {
		const { api } = setup({ ...DEFAULT_LIMITS, newGuestRate: 0.001, newGuestBurst: 2 });
		const { cookie } = await visit(api);
		expect((await send(api, '/api/guest', { method: 'DELETE', cookie })).status).toBe(204);
		expect((await send(api, '/api/session', { method: 'POST', cookie })).status).toBe(200);
		expect((await send(api, '/api/session', { method: 'POST', cookie })).status).toBe(429);
	});

	it('keep no address: limits are kept under keyed hashes', async () => {
		const { api, site } = setup(DEFAULT_LIMITS);
		await visit(api, { peer: '203.0.113.77' });
		const held = JSON.stringify([site.limiters.http, site.limiters.newGuest], (_key, value) =>
			value instanceof Map ? [...value.keys()] : value
		);
		expect(held).toContain(site.network('203.0.113.77'));
		expect(held).not.toContain('203.0.113');
	});
});

describe('paths and methods', () => {
	it('answers 404 for a path it does not serve and 405 for a method it does not take', async () => {
		const { api } = setup();
		for (const path of ['/api', '/api/', '/api/sessions', '/api/session/x', '/api/guest/']) {
			const response = await send(api, path);
			expect(response.status, path).toBe(404);
			expect(await response.json()).toEqual({ detail: 'Not Found' });
		}
		const wrong = await send(api, '/api/guest');
		expect(wrong.status).toBe(405);
		expect(wrong.headers.get('allow')).toBe('PATCH, DELETE');
		expect((await send(api, '/api/config', { method: 'POST' })).status).toBe(405);
	});
});

describe('parseCookies', () => {
	it('reads cookies by name, the first of each', () => {
		const cookies = parseCookies('a=1; hk_session=s1.x; b = 2 ;hk_session=other; flag');
		expect([...cookies]).toEqual([
			['a', '1'],
			['hk_session', 's1.x'],
			['b', '2']
		]);
		expect(parseCookies(null).size).toBe(0);
	});
});
