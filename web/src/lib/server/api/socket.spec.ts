import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { issueSession, publicRef } from './auth.ts';
import { RequestError } from './errors.ts';
import type { GuestRecord } from './guests.ts';
import { DEFAULT_LIMITS, UNLIMITED, type Limits } from './limits.ts';
import { BURNED_MESSAGE, CLOSE_SESSION_ENDED, Site } from './site.ts';
import {
	CLOSE_INTERNAL,
	CLOSE_POLICY,
	createSocketServer,
	HELLO_FIRST_MESSAGE,
	NO_SESSION_MESSAGE,
	TOO_MANY_SOCKETS_MESSAGE,
	UPDATE_MESSAGE,
	type Connection,
	type RoomHandler,
	type SocketSession
} from './socket.ts';

const secret = Buffer.from('a secret for the socket tests');
const HELLO = JSON.stringify({ type: 'hello', protocol: 1 });

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function setup(limits: Readonly<Limits> = UNLIMITED, rooms: RoomHandler | null = null) {
	const time = { now: 1_800_000_000, mono: 0 };
	const site = new Site({
		secret,
		limits: { ...limits, clock: () => time.mono },
		clock: () => time.now
	});
	const sockets = createSocketServer(site, { rooms, helloSeconds: 30 });
	return { site, sockets, time };
}

/** One end of a socket, as a test holds it. */
class Client {
	readonly received: p.ServerMessage[] = [];
	closedWith: number | null = null;
	readonly session: SocketSession;

	constructor(
		sockets: ReturnType<typeof createSocketServer>,
		cookie: string | null,
		client?: string
	) {
		this.session = sockets.open(
			{
				send: (text, sent) => {
					this.received.push(JSON.parse(text) as p.ServerMessage);
					sent();
				},
				close: (code) => {
					this.closedWith = code;
					// The transport tells the session, as `ws` does when a socket closes.
					this.session.closed();
				}
			},
			{
				cookie: cookie ? `hk_session=${cookie}` : null,
				peer: '203.0.113.7',
				forwardedFor: null,
				client
			}
		);
	}

	async say(message: unknown): Promise<void> {
		this.session.receive(typeof message === 'string' ? message : JSON.stringify(message));
		await this.session.idle();
	}

	get last(): p.ServerMessage | undefined {
		return this.received[this.received.length - 1];
	}
}

async function guestOf(site: Site): Promise<{ guest: GuestRecord; cookie: string }> {
	const guest = await site.guests.create();
	return { guest, cookie: issueSession(secret, guest.guestId, site.clock()) };
}

describe('the hello', () => {
	it('opens the socket as the guest of the handshake’s cookie', async () => {
		const { site, sockets } = setup();
		const { guest, cookie } = await guestOf(site);
		const client = new Client(sockets, cookie, 'ios/3');
		await client.say(HELLO);
		expect(client.received).toEqual([
			{ type: 'welcome', protocol: 1, ref: publicRef(guest.guestId), callsign: guest.callsign }
		]);
		expect(JSON.stringify(client.received)).not.toContain(guest.guestId);
		expect(client.closedWith).toBeNull();
		expect(site.sockets(guest.guestId)).toBe(1);
		expect(site.counts.snapshot().socket).toEqual({ site: 0, ios: 1 });
	});

	it('refuses a socket with no session, or one that names nobody', async () => {
		const { site, sockets } = setup();
		const burned = await guestOf(site);
		await site.burn(burned.guest.guestId);
		const forged = issueSession(Buffer.from('another secret'), burned.guest.guestId, site.clock());
		for (const cookie of [null, 'nonsense', forged, burned.cookie]) {
			const client = new Client(sockets, cookie);
			await client.say(HELLO);
			expect(client.received).toEqual([
				{ type: 'error', code: 'unauthorized', message: NO_SESSION_MESSAGE }
			]);
			expect(client.closedWith).toBe(CLOSE_POLICY);
		}
	});

	it('must come first, and be this protocol’s', async () => {
		const { site, sockets } = setup();
		const { cookie } = await guestOf(site);
		const cases: [unknown, string][] = [
			[{ type: 'floor.claim' }, HELLO_FIRST_MESSAGE],
			['not json', HELLO_FIRST_MESSAGE],
			[{ type: 'hello' }, HELLO_FIRST_MESSAGE],
			[{ type: 'hello', protocol: 1, extra: true }, UPDATE_MESSAGE],
			// A page or an app of another version is told to update, not that it sent nonsense.
			[{ type: 'hello', protocol: 2 }, UPDATE_MESSAGE],
			['{"type":"hello","protocol":1.0}', UPDATE_MESSAGE]
		];
		for (const [said, message] of cases) {
			const client = new Client(sockets, cookie);
			await client.say(said);
			expect(client.received, JSON.stringify(said)).toEqual([
				{ type: 'error', code: 'bad_request', message }
			]);
			expect(client.closedWith).toBe(CLOSE_POLICY);
			// Nothing sent after a refusal is handled.
			await client.say(HELLO);
			expect(client.received).toHaveLength(1);
		}
	});

	it('must come within half a minute', async () => {
		vi.useFakeTimers();
		const { site, sockets } = setup();
		const { cookie } = await guestOf(site);
		const silent = new Client(sockets, cookie);
		const prompt = new Client(sockets, cookie);
		await prompt.say(HELLO);
		await vi.advanceTimersByTimeAsync(29_000);
		expect(silent.closedWith).toBeNull();
		await vi.advanceTimersByTimeAsync(1_000);
		await silent.session.idle();
		expect(silent.received).toEqual([
			{ type: 'error', code: 'bad_request', message: HELLO_FIRST_MESSAGE }
		]);
		expect(silent.closedWith).toBe(CLOSE_POLICY);
		expect(prompt.closedWith).toBeNull();
	});
});

describe('after the hello', () => {
	it('serves nothing else until rooms arrive', async () => {
		const { site, sockets } = setup();
		const { cookie } = await guestOf(site);
		const client = new Client(sockets, cookie);
		await client.say(HELLO);
		await client.say({ type: 'floor.claim', room: 'r_one' });
		expect(client.last).toEqual({
			type: 'error',
			code: 'bad_request',
			message: 'That message is not served here.'
		});
		for (const said of ['not json', '[]', '{"type":7}', '"hello"', '{}']) {
			await client.say(said);
			expect(client.last, said).toEqual({
				type: 'error',
				code: 'bad_request',
				message: 'Messages are JSON objects with a type.'
			});
		}
		// A second hello is a message like any other, and the socket stays open.
		await client.say(HELLO);
		expect(client.last).toMatchObject({ type: 'error', code: 'bad_request' });
		expect(client.closedWith).toBeNull();
	});

	it('hands messages to the rooms in order, and answers a refusal with its code', async () => {
		const handled: string[] = [];
		const closed: string[] = [];
		const rooms: RoomHandler = {
			async handle(connection: Connection, message) {
				// Slower for the first message: order must hold all the same.
				if (message.n === 1) await new Promise((r) => setTimeout(r, 20));
				handled.push(`${connection.guest.callsign}:${String(message.n)}`);
				if (message.type === 'refuse') throw new RequestError('rate_limited', 'Not so fast.');
			},
			async closed(connection) {
				closed.push(connection.guest.guestId);
			}
		};
		const { site, sockets } = setup(UNLIMITED, rooms);
		const { guest, cookie } = await guestOf(site);
		const client = new Client(sockets, cookie);
		client.session.receive(HELLO);
		client.session.receive(JSON.stringify({ type: 'any', n: 1 }));
		client.session.receive(JSON.stringify({ type: 'refuse', n: 2 }));
		client.session.receive(JSON.stringify({ type: 'any', n: 3 }));
		await client.session.idle();
		expect(handled).toEqual([1, 2, 3].map((n) => `${guest.callsign}:${n}`));
		expect(client.received.slice(1)).toEqual([
			{ type: 'error', code: 'rate_limited', message: 'Not so fast.' }
		]);
		client.session.closed();
		await client.session.idle();
		expect(closed).toEqual([guest.guestId]);
		expect(site.sockets(guest.guestId)).toBe(0);
	});

	it('closes a socket whose message the server failed on, saying nothing of why', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const rooms: RoomHandler = {
			handle: async () => {
				throw new Error('a bug');
			},
			closed: async () => {}
		};
		const { site, sockets } = setup(UNLIMITED, rooms);
		const { cookie } = await guestOf(site);
		const client = new Client(sockets, cookie);
		await client.say(HELLO);
		await client.say({ type: 'any' });
		expect(client.received).toHaveLength(1);
		expect(client.closedWith).toBe(CLOSE_INTERNAL);
		expect(logged).toHaveBeenCalledOnce();
	});

	it('slows a socket that sends too fast, and closes one that keeps on', async () => {
		const { site, sockets, time } = setup({
			...DEFAULT_LIMITS,
			socketRate: 1,
			socketBurst: 2,
			socketStrikes: 3
		});
		const { cookie } = await guestOf(site);
		const client = new Client(sockets, cookie);
		await client.say(HELLO);
		const codes = async (count: number) => {
			const from = client.received.length;
			for (let i = 0; i < count; i++) await client.say({ type: 'any' });
			return client.received.slice(from).map((m) => (m as p.ErrorMessage).code);
		};
		// The hello is not counted; two messages pass, then the rest are refused.
		expect(await codes(4)).toEqual(['bad_request', 'bad_request', 'rate_limited', 'rate_limited']);
		expect(client.closedWith).toBeNull();
		// A pause forgives the strikes so far.
		time.mono += 1;
		expect(await codes(1)).toEqual(['bad_request']);
		expect(await codes(3)).toEqual(['rate_limited', 'rate_limited', 'rate_limited']);
		expect(client.last).toEqual({
			type: 'error',
			code: 'rate_limited',
			message: 'Too many messages: reload the page to carry on.'
		});
		expect(client.closedWith).toBe(CLOSE_POLICY);
	});

	it('holds a guest to a few sockets at once', async () => {
		const { site, sockets } = setup({ ...DEFAULT_LIMITS, socketsPerGuest: 2 });
		const { guest, cookie } = await guestOf(site);
		const other = await guestOf(site);
		const [first, second, third] = [1, 2, 3].map(() => new Client(sockets, cookie));
		for (const client of [first, second, third]) await client.say(HELLO);
		expect(third.received).toEqual([
			{ type: 'error', code: 'rate_limited', message: TOO_MANY_SOCKETS_MESSAGE }
		]);
		expect(third.closedWith).toBe(CLOSE_POLICY);
		expect(site.sockets(guest.guestId)).toBe(2);
		// Another guest is not held back, and a closed socket makes room.
		const theirs = new Client(sockets, other.cookie);
		await theirs.say(HELLO);
		expect(theirs.last).toMatchObject({ type: 'welcome' });
		first.session.closed();
		await first.session.idle();
		const fourth = new Client(sockets, cookie);
		await fourth.say(HELLO);
		expect(fourth.last).toMatchObject({ type: 'welcome' });
	});
});

describe('a guest’s sockets', () => {
	it('all hear a new callsign', async () => {
		const { site, sockets } = setup();
		const { guest, cookie } = await guestOf(site);
		const other = await guestOf(site);
		const [mine, alsoMine, theirs] = [cookie, cookie, other.cookie].map(
			(one) => new Client(sockets, one)
		);
		for (const client of [mine, alsoMine, theirs]) await client.say(HELLO);
		expect(await site.rename(guest, ' Night  Owl ')).toEqual({
			guestId: guest.guestId,
			callsign: 'Night Owl'
		});
		const told = { type: 'guest', ref: publicRef(guest.guestId), callsign: 'Night Owl' };
		expect(mine.last).toEqual(told);
		expect(alsoMine.last).toEqual(told);
		expect(theirs.received).toHaveLength(1);
		// A callsign that may not be used changes nothing and tells nobody.
		expect(await site.rename(guest, 'Host')).toBeNull();
		expect(mine.received).toHaveLength(2);
	});

	it('all close when the identity is burned, and no other', async () => {
		const { site, sockets } = setup();
		const { guest, cookie } = await guestOf(site);
		const other = await guestOf(site);
		const [mine, alsoMine, theirs] = [cookie, cookie, other.cookie].map(
			(one) => new Client(sockets, one)
		);
		for (const client of [mine, alsoMine, theirs]) await client.say(HELLO);
		await site.burn(guest.guestId);
		for (const client of [mine, alsoMine]) {
			expect(client.last).toEqual({ type: 'error', code: 'unauthorized', message: BURNED_MESSAGE });
			expect(client.closedWith).toBe(CLOSE_SESSION_ENDED);
			await client.session.idle();
		}
		expect(site.sockets(guest.guestId)).toBe(0);
		expect(await site.guests.get(guest.guestId)).toBeNull();
		expect(theirs.closedWith).toBeNull();
		expect(site.sockets(other.guest.guestId)).toBe(1);
		// Nothing more is handled on a burned guest's socket.
		await mine.say({ type: 'any' });
		expect(mine.last).toMatchObject({ code: 'unauthorized' });
	});
});

describe('handshakes', () => {
	it('are allowed from the site’s own pages and from clients that are not browsers', () => {
		const site = new Site({ secret });
		const sockets = createSocketServer(site, { allowedOrigins: ['https://radio.example.org/'] });
		expect(sockets.allowed('https://hollerkey.com', 'hollerkey.com')).toBe(true);
		expect(sockets.allowed(undefined, 'hollerkey.com')).toBe(true);
		expect(sockets.allowed('https://radio.example.org', 'hollerkey.com')).toBe(true);
		expect(sockets.allowed('https://example.com', 'hollerkey.com')).toBe(false);
		expect(sockets.allowed('null', 'hollerkey.com')).toBe(false);
	});
});
