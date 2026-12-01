// A room server for tests (P2.1): a site in memory, its API and sockets, and a
// voice service that records the member lists it is sent.
import type * as p from '../../protocol-v1.ts';
import { createApi, type ApiHandler } from '../api/api.ts';
import { issueSession } from '../api/auth.ts';
import type { GuestRecord } from '../api/guests.ts';
import { UNLIMITED, type Limits } from '../api/limits.ts';
import type { SafetyStore } from '../api/safety.ts';
import { Site } from '../api/site.ts';
import { createSocketServer, type SocketServer, type SocketSession } from '../api/socket.ts';
import { Voice, type VoiceLink } from '../api/voice.ts';
import type { MemberList } from '../voice/members.ts';
import { Rooms, type RoomsOptions } from './rooms.ts';
import { MemoryRoomStore, type RoomStore } from './store.ts';

export const secret = Buffer.from('a secret for the room server tests');
export const HOST = 'hollerkey.test';
export const ORIGIN = `https://${HOST}`;

/** A voice service that takes every list while it is up, and keeps them. */
export function recordingVoice(now: () => number, safety?: SafetyStore) {
	const lists: MemberList[] = [];
	const link: VoiceLink & { up: boolean } = {
		up: true,
		async send(list) {
			if (!link.up) throw new Error('the voice service refused a member list: 503');
			lists.push(list);
		}
	};
	const voice = new Voice({
		secret,
		link,
		now,
		...(safety && {
			blocksOf: (guestId: string) => safety.blocksInvolving(guestId),
			silencedUntil: (_room: string, guestId: string) =>
				safety.speakingSuspendedUntil(guestId, now())
		}),
		log: { info: () => {}, warn: () => {} },
		retry: { firstMs: 5, mostMs: 20 }
	});
	return { voice, link, lists };
}

export interface Setup {
	site: Site;
	rooms: Rooms;
	api: ApiHandler;
	sockets: SocketServer;
	store: RoomStore;
	time: { now: number };
	lists: MemberList[];
	link: VoiceLink & { up: boolean };
}

export function setup(
	options: {
		store?: RoomStore;
		limits?: Readonly<Limits>;
		voice?: boolean;
		rooms?: Partial<RoomsOptions>;
		site?: Site;
	} = {}
): Setup {
	const time = { now: 1_800_000_000 };
	const site =
		options.site ??
		new Site({
			secret,
			limits: { ...(options.limits ?? UNLIMITED), clock: () => time.now },
			clock: () => time.now
		});
	const store = options.store ?? new MemoryRoomStore();
	const { voice, link, lists } = recordingVoice(() => time.now, site.safety);
	const rooms = new Rooms({
		store,
		guests: site.guests,
		voice: options.voice === false ? null : voice,
		clock: () => time.now,
		limiters: site.limiters,
		...options.rooms
	});
	site.watch(rooms);
	return {
		site,
		rooms,
		api: createApi(site, { rooms }),
		sockets: createSocketServer(site, { rooms }),
		store,
		time,
		lists,
		link
	};
}

/** One guest's socket, as a test holds it. */
export class Client {
	readonly received: p.ServerMessage[] = [];
	closedWith: number | null = null;
	readonly session: SocketSession;

	constructor(
		sockets: SocketServer,
		readonly cookie: string
	) {
		this.session = sockets.open(
			{
				send: (text, sent) => {
					this.received.push(JSON.parse(text) as p.ServerMessage);
					sent();
				},
				close: (code) => {
					this.closedWith = code;
					this.session.closed();
				}
			},
			{ cookie: `hk_session=${cookie}`, peer: '203.0.113.7', forwardedFor: null }
		);
	}

	async say(message: unknown): Promise<void> {
		this.session.receive(typeof message === 'string' ? message : JSON.stringify(message));
		await this.session.idle();
	}

	/** Send the hello. */
	async open(): Promise<this> {
		await this.say({ type: 'hello', protocol: 1 });
		return this;
	}

	join(how: { room?: string; invite?: string }): Promise<void> {
		return this.say({ type: 'join', room: how.room ?? null, invite: how.invite ?? null });
	}

	leave(room: string): Promise<void> {
		return this.say({ type: 'leave', room });
	}

	/** The socket went away, as a reload or a lost network does. */
	async drop(): Promise<void> {
		this.session.closed();
		await this.session.idle();
	}

	get last(): p.ServerMessage | undefined {
		return this.received[this.received.length - 1];
	}

	/** The latest room state this socket heard, for one room. */
	state(room: string): p.RoomState | null {
		for (let at = this.received.length - 1; at >= 0; at -= 1) {
			const message = this.received[at];
			if (message.type === 'left' && message.room === room) return null;
			if (message.type === 'room' && message.room.id === room) return message.room;
		}
		return null;
	}

	errors(): p.ErrorMessage[] {
		return this.received.filter((message): message is p.ErrorMessage => message.type === 'error');
	}
}

/** A guest and their session cookie. */
export async function guestOf(site: Site): Promise<{ guest: GuestRecord; cookie: string }> {
	const guest = await site.guests.create();
	return { guest, cookie: issueSession(secret, guest.guestId, site.clock()) };
}

/** Send one request as a page of the site would. */
export function send(
	api: ApiHandler,
	method: string,
	path: string,
	cookie?: string | null,
	body?: unknown
): Promise<Response> {
	const headers = new Headers({ host: HOST, origin: ORIGIN });
	if (cookie) headers.set('cookie', `hk_session=${cookie}`);
	return api(
		new Request(`${ORIGIN}${path}`, {
			method,
			headers,
			body: body === undefined ? null : JSON.stringify(body)
		}),
		{ peer: '203.0.113.7' }
	);
}

/** Make a room through the API, as its maker. */
export async function makeRoom(
	api: ApiHandler,
	cookie: string,
	body: (Omit<p.CreateRoomRequest, 'floor'> & Partial<p.CreateRoomRequest>) | 'quick' = {
		mode: 'walkie_talkie',
		persistent: false
	}
): Promise<p.CreateRoomResponse> {
	const response =
		body === 'quick'
			? await send(api, 'POST', '/api/rooms/quick', cookie)
			: await send(api, 'POST', '/api/rooms', cookie, body);
	if (response.status !== 201) {
		throw new Error(`making a room answered ${response.status}: ${await response.text()}`);
	}
	return (await response.json()) as p.CreateRoomResponse;
}
