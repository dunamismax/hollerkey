// The voice service's rooms (P1.4): one for each room with people in voice,
// each a mediasoup Router for its audio, pinned to one worker of the pool
// (media.ts), and the MLS delivery service for its group (delivery.ts), behind
// HollerKey voice signalling v1 (src/lib/voice/signalling.ts).
//
// A socket's first message is `hello`, with a voice token from the room
// server (tokens.ts). Everything a room does happens in that room's order: its
// sockets' requests and their departures, one at a time, so the delivery
// service sees one commit at a time and every client hears of each change in
// the order it happened. A socket's answers come in the order it asked.
//
// The service keeps everything in memory and nothing after a room empties. It
// logs counts, durations and errors (log.ts), never who.
import { randomBytes } from 'node:crypto';
import type { types as ms } from 'mediasoup';
import { Delivery, type Outcome } from '../../voice/delivery.ts';
import type { Identity } from '../../voice/group.ts';
import {
	CLOSE,
	MAX_MESSAGE_BYTES,
	MAX_PEOPLE,
	REQUEST_TYPES,
	speakerCap,
	VOICE_PROTOCOL,
	fromBase64,
	toBase64,
	type Answer,
	type ClientMessage,
	type Notice,
	type PeerInfo,
	type PeerStatus,
	type RequestType,
	type Requests,
	type VoiceError
} from '../../voice/signalling.ts';
import { Buckets, GUEST_HELLOS, GUEST_MESSAGES } from './limits.ts';
import { redact, type Log } from './log.ts';
import { AUDIO_LEVEL_URI, type Media, type Slot } from './media.ts';
import type { MemberList } from './members.ts';
import { TokenLedger, readToken } from './tokens.ts';

// What one socket may send: a burst, then a steady rate. Joining takes about
// ten requests; a client then sends little beyond its walkie-talkie's key.
export const RATE = { burst: 60, perSecond: 20 };
// How long a socket may stay open before its hello is answered. A client
// says hello at once; a socket that said nothing would otherwise stay as long
// as it answered pings.
export const HELLO_MS = 10_000;

// The service's end of one WebSocket.
export interface Transport {
	send(text: string): void;
	close(code: number, reason: string): void;
}

export interface Session {
	receive(text: string): void;
	/** The socket closed, with the code it closed with (1006 when it was cut off). */
	closed(code?: number): void;
}

export type VoiceServiceOptions = {
	// The voice key (tokens.ts `voiceKey`).
	key: Uint8Array;
	media: Media;
	log: Log;
	// Seconds since the epoch.
	now?: () => number;
	rate?: { burst: number; perSecond: number };
	// What one guest may do across all their sockets (limits.ts).
	guestHellos?: { burst: number; perSecond: number };
	guestMessages?: { burst: number; perSecond: number };
	helloMs?: number;
	// The most rooms, and the most people across them, the service carries at
	// once: what the host's uplink allows. Without them, no limit.
	maxRooms?: number;
	maxPeople?: number;
};

class Failure extends Error {
	readonly code: VoiceError;
	readonly groupInfo: string | null | undefined;

	constructor(code: VoiceError, groupInfo?: string | null) {
		super(code);
		this.code = code;
		this.groupInfo = groupInfo;
	}
}

function fail(code: VoiceError, groupInfo?: string | null): never {
	throw new Failure(code, groupInfo);
}

type Peer = {
	id: string;
	identity: Identity;
	transport: Transport;
	leaf: number | null;
	send: ms.WebRtcTransport | null;
	recv: ms.WebRtcTransport | null;
	producer: ms.Producer | null;
	consumers: Map<string, ms.Consumer>;
	// What the person last said of themself (`status`).
	status: PeerStatus;
	// When they were let in, in seconds, and the code their socket closed
	// with, the service's own or the client's: the line saying they left gives
	// both, a count and a duration with nobody named (P6.2).
	joined: number;
	closed: number | null;
};

type Accepted = Extract<Outcome, { accepted: true }>;

// Who a room lets into its voice, from its last member list (members.ts),
// and who of them may not speak, until when in milliseconds.
type Allowed = {
	at: number;
	members: Set<string>;
	blocks: Set<string>;
	silenced: Map<string, number>;
};
const memberKey = ({ member, publicRef }: Identity) => `${member}:${publicRef}`;
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
// A list that empties a room is kept this long, so a token issued just before
// it cannot open the room again.
const EMPTY_KEPT_MS = 120_000;
type Request = Exclude<ClientMessage, { type: 'hello' }>;
type Reply = (result: object) => void;

class Room {
	readonly id: string;
	readonly number: number;
	readonly opened: number;
	readonly router: ms.Router;
	readonly slot: Slot;
	readonly delivery: Delivery;
	peers = new Map<string, Peer>();
	most = 0;
	// The members who refused each recent newcomer's commit, by the epoch it started.
	refusals = new Map<bigint, Set<number>>();
	#queue: Promise<void> = Promise.resolve();

	constructor(
		id: string,
		number: number,
		opened: number,
		{ router, slot }: { router: ms.Router; slot: Slot },
		delivery: Delivery
	) {
		this.id = id;
		this.number = number;
		this.opened = opened;
		this.router = router;
		this.slot = slot;
		this.delivery = delivery;
	}

	// How many people send audio now: producers that are not paused.
	get speakers(): number {
		let count = 0;
		for (const peer of this.peers.values()) if (peer.producer && !peer.producer.paused) count += 1;
		return count;
	}

	// Run `work` after everything the room was asked to do before it.
	serial<T>(work: () => Promise<T>): Promise<T> {
		const done = this.#queue.then(work);
		this.#queue = done.then(
			() => {},
			() => {}
		);
		return done;
	}

	tell(peer: Peer, notice: Notice): void {
		peer.transport.send(JSON.stringify(notice));
	}

	tellAll(notice: Notice, except?: Peer): void {
		for (const peer of this.peers.values()) if (peer !== except) this.tell(peer, notice);
	}

	info(peer: Peer): PeerInfo {
		return { peer: peer.id, leaf: peer.leaf, producer: peer.producer?.id ?? null, ...peer.status };
	}

	groupInfo(): string | null {
		const info = this.delivery.groupInfo;
		return info ? toBase64(info) : null;
	}
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= 64;

// A message of this protocol, as far as its id and type. Each request's fields
// are checked where it is handled; mediasoup checks the WebRTC parameters.
function parse(text: string): ClientMessage | null {
	let message: unknown;
	try {
		message = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(message)) return null;
	if (!Number.isSafeInteger(message.id) || (message.id as number) < 0) return null;
	if (!REQUEST_TYPES.includes(message.type as RequestType)) return null;
	return message as ClientMessage;
}

function withoutAudioLevel(capabilities: ms.RtpCapabilities): ms.RtpCapabilities {
	return {
		...capabilities,
		headerExtensions: capabilities.headerExtensions?.filter(({ uri }) => uri !== AUDIO_LEVEL_URI)
	};
}

/** The counts behind {@link VoiceService.tally}, each since the service started (P6.2). */
type Tally = {
	/** People let into a room's voice. */
	joins: number;
	/** People who left, by the code their socket closed with (`4409`, `1006`, …). */
	left: Record<string, number>;
	/** Hellos refused, by the code the client was told (`bad-token`, `not-member`, `full`, …). */
	refused: Record<string, number>;
	/** Sockets closed for saying no hello, sending too much or not speaking voice signalling. */
	dropped: number;
	/** Requests that failed in the service itself, not by a rule. */
	failed_requests: number;
	/** Media transports whose ICE lost its path, and clients that asked for ICE again. */
	paths_lost: number;
	ice_restarts: number;
	/** Media transports whose DTLS handshake failed. */
	dtls_failed: number;
	/** Media workers that died and were replaced. */
	media_deaths: number;
};

/** What `GET /counts` answers on the voice service's loopback port (P6.2): numbers, never who. */
export type VoiceTally = Tally & {
	/** When the service started, in seconds since the epoch. */
	since: number;
	rooms: number;
	people: number;
	rooms_opened: number;
};

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class VoiceService {
	#key: Uint8Array;
	#media: Media;
	#log: Log;
	#now: () => number;
	#rate: { burst: number; perSecond: number };
	#ledger = new TokenLedger();
	#rooms = new Map<string, Room>();
	#opening = new Map<string, Promise<Room>>();
	#allowed = new Map<string, Allowed>();
	#roomsOpened = 0;
	#since: number;
	#tally: Tally = {
		joins: 0,
		left: {},
		refused: {},
		dropped: 0,
		failed_requests: 0,
		paths_lost: 0,
		ice_restarts: 0,
		dtls_failed: 0,
		media_deaths: 0
	};
	#closing = false;
	#hellos: Buckets;
	#messages: Buckets;
	#helloMs: number;
	#maxRooms: number;
	#maxPeople: number;
	// Each suspended person's timer, which lets them speak again when it ends.
	#lifts = new Map<Peer, ReturnType<typeof setTimeout>>();

	constructor({
		key,
		media,
		log,
		now,
		rate,
		guestHellos,
		guestMessages,
		helloMs,
		maxRooms,
		maxPeople
	}: VoiceServiceOptions) {
		this.#key = key;
		this.#media = media;
		this.#log = (line) => log(redact(line));
		this.#now = now ?? (() => Date.now() / 1000);
		this.#since = this.#now();
		this.#rate = rate ?? RATE;
		const hellos = guestHellos ?? GUEST_HELLOS;
		const messages = guestMessages ?? GUEST_MESSAGES;
		this.#hellos = new Buckets(hellos.perSecond, hellos.burst, this.#now);
		this.#messages = new Buckets(messages.perSecond, messages.burst, this.#now);
		this.#helloMs = helloMs ?? HELLO_MS;
		this.#maxRooms = maxRooms ?? Infinity;
		this.#maxPeople = maxPeople ?? Infinity;
		media.onreset = () => this.#reset();
		media.ondied = (slot) => this.#mediaDied(slot);
	}

	/** What the service has seen since it started (P6.2): counts alone, never who. */
	get tally(): VoiceTally {
		return {
			since: this.#since,
			...this.counts,
			rooms_opened: this.#roomsOpened,
			...structuredClone(this.#tally)
		};
	}

	#count(name: Exclude<keyof Tally, 'refused' | 'left'>): void {
		this.#tally[name]++;
	}

	// How many rooms are open and how many people are in them.
	get counts(): { rooms: number; people: number } {
		let people = 0;
		for (const room of this.#rooms.values()) people += room.peers.size;
		return { rooms: this.#rooms.size, people };
	}

	open(transport: Transport): Session {
		let joined: { room: Room; peer: Peer } | null = null;
		let hello: Promise<void> | null = null;
		let tokens = this.#rate.burst;
		let last = this.#now();
		let gone = false;
		let departed = false;
		let queue: Promise<void> = Promise.resolve();

		const answer = (message: Answer) => {
			if (!gone) transport.send(JSON.stringify(message));
		};
		const refuse = (id: number, error: unknown) => {
			if (error instanceof Failure) {
				answer({
					id,
					ok: false,
					error: error.code,
					...(error.groupInfo !== undefined ? { groupInfo: error.groupInfo } : {})
				});
			} else {
				answer({ id, ok: false, error: 'failed' });
			}
		};
		const depart = async (code: number | null) => {
			gone = true;
			if (departed) return;
			departed = true;
			await hello;
			if (joined) {
				const { room, peer } = joined;
				peer.closed ??= code;
				await room.serial(() => this.#depart(room, peer));
			}
		};
		const shut = (code: number, why: string) => {
			if (gone) return;
			gone = true;
			clearTimeout(deadline);
			transport.close(code, why);
			void depart(code);
		};
		// A socket that has not been let in by then is closed.
		const deadline = setTimeout(() => {
			if (joined) return;
			this.#log('closed a socket that said no hello');
			this.#count('dropped');
			shut(CLOSE.protocol, 'no hello');
		}, this.#helloMs);
		deadline.unref?.();

		const handle = async (message: ClientMessage) => {
			if (gone) return;
			if (message.type === 'hello') {
				if (joined) {
					answer({ id: message.id, ok: false, error: 'bad-request' });
					return;
				}
				try {
					const { room, peer, welcome } = await this.#hello(message, transport);
					joined = { room, peer };
					clearTimeout(deadline);
					answer({ ...welcome, id: message.id, ok: true });
				} catch (error) {
					refuse(message.id, error);
					const code = error instanceof Failure ? error.code : 'failed';
					this.#tally.refused[code] = (this.#tally.refused[code] ?? 0) + 1;
					shut(
						code === 'bad-token'
							? CLOSE.unauthorised
							: code === 'not-member'
								? CLOSE.removedFromRoom
								: code === 'too-many'
									? CLOSE.rate
									: code === 'full'
										? CLOSE.full
										: CLOSE.protocol,
						'hello refused'
					);
				}
				return;
			}
			if (!joined) {
				answer({ id: message.id, ok: false, error: 'bad-request' });
				return;
			}
			const { room, peer } = joined;
			await room.serial(async () => {
				let replied = false;
				const reply: Reply = (result) => {
					replied = true;
					answer({ ...result, id: message.id, ok: true } as Answer);
				};
				try {
					if (room.peers.get(peer.id) !== peer) fail('failed');
					await this.#request(room, peer, message, reply);
				} catch (error) {
					if (!(error instanceof Failure)) {
						this.#log(`room ${room.number}: ${message.type} failed: ${reason(error)}`);
						this.#count('failed_requests');
					}
					if (!replied) refuse(message.id, error);
				}
			});
		};

		return {
			receive: (text) => {
				if (gone) return;
				if (text.length > MAX_MESSAGE_BYTES) {
					this.#count('dropped');
					shut(CLOSE.protocol, 'too large');
					return;
				}
				const now = this.#now();
				tokens = Math.min(this.#rate.burst, tokens + (now - last) * this.#rate.perSecond);
				last = now;
				// A socket's own limit, then its guest's across all their sockets.
				const guest = (joined as { peer: Peer } | null)?.peer.identity.publicRef;
				if (tokens < 1 || (guest !== undefined && !this.#messages.allow(guest))) {
					this.#log('closed a socket that sent too much');
					this.#count('dropped');
					shut(CLOSE.rate, 'too many messages');
					return;
				}
				tokens -= 1;
				const message = parse(text);
				if (!message || (!joined && !hello && message.type !== 'hello')) {
					this.#count('dropped');
					shut(CLOSE.protocol, 'not voice signalling v1');
					return;
				}
				const done = queue.then(() => handle(message));
				if (message.type === 'hello' && !hello) hello = done.catch(() => {});
				queue = done.catch((error: unknown) => {
					this.#log(`a request failed: ${reason(error)}`);
				});
			},
			closed: (code) => {
				clearTimeout(deadline);
				void depart(code ?? null);
			}
		};
	}

	// The room's voice, opened if nobody is in it yet.
	async #roomFor(id: string): Promise<Room> {
		const open = this.#rooms.get(id);
		if (open) return open;
		let opening = this.#opening.get(id);
		if (!opening) {
			// As many rooms as the host's uplink allows, and no more.
			if (this.#rooms.size + this.#opening.size >= this.#maxRooms) {
				this.#log('refused a hello: every room is taken');
				fail('full');
			}
			opening = (async () => {
				const placed = await this.#media.createRouter();
				let delivery: Delivery;
				try {
					delivery = await Delivery.create(randomBytes(16), () => this.#now() * 1000);
				} catch (error) {
					placed.router.close();
					throw error;
				}
				const room = new Room(id, ++this.#roomsOpened, this.#now(), placed, delivery);
				this.#rooms.set(id, room);
				this.#log(`room ${room.number} opened on worker ${placed.slot.index}`);
				return room;
			})();
			this.#opening.set(id, opening);
			const forget = () => this.#opening.delete(id);
			opening.then(forget, forget);
		}
		return opening;
	}

	async #hello(
		message: Extract<ClientMessage, { type: 'hello' }>,
		transport: Transport
	): Promise<{ room: Room; peer: Peer; welcome: Requests['hello']['response'] }> {
		if (this.#closing) fail('failed');
		if (message.v !== VOICE_PROTOCOL) fail('unsupported-version');
		const now = this.#now();
		const token = readToken(this.#key, message.token, message.room, now);
		if (typeof token === 'string') {
			this.#log(`refused a token: ${token}`);
			fail('bad-token');
		}
		if (!this.#ledger.admit(token, now)) {
			this.#log('refused a token: reused');
			fail('bad-token');
		}
		// However many tokens they hold, a guest comes in only so often.
		if (!this.#hellos.allow(token.publicRef)) {
			this.#log('refused a hello: too many from one guest');
			fail('too-many');
		}
		const identity: Identity = { publicRef: token.publicRef, member: token.member };
		// A room can close while someone waits to come in; they open the next one.
		for (;;) {
			const room = await this.#roomFor(token.room);
			const entered = await room.serial(async () => {
				if (this.#rooms.get(token.room) !== room) return null;
				try {
					return await this.#enter(room, identity, transport);
				} catch (error) {
					// A room opened for someone who was then refused is not left open.
					if (room.peers.size === 0 && this.#rooms.get(room.id) === room) this.#shut(room);
					throw error;
				}
			});
			if (entered) return entered;
		}
	}

	// Close a room nobody is in.
	#shut(room: Room): void {
		room.delivery.close();
		room.router.close();
		if (this.#rooms.get(room.id) === room) this.#rooms.delete(room.id);
		const lasted = Math.round(this.#now() - room.opened);
		this.#log(`room ${room.number} closed after ${lasted} s, at most ${room.most} in voice`);
	}

	// Let someone into a room, in that room's order.
	async #enter(
		room: Room,
		identity: Identity,
		transport: Transport
	): Promise<{ room: Room; peer: Peer; welcome: Requests['hello']['response'] } | null> {
		// The room server has the last word on who is a member. Before it has
		// said (the voice service has just started), the token alone admits.
		const allowed = this.#allowed.get(room.id);
		if (allowed && !allowed.members.has(memberKey(identity))) {
			this.#log('refused a socket: not a member');
			fail('not-member');
		}
		// One socket a member: a client that comes back, or a new holder of the
		// member number, takes the place of whoever had it.
		for (const other of [...room.peers.values()]) {
			if (other.identity.member === identity.member) {
				other.transport.close(CLOSE.replaced, 'the member joined again');
				await this.#depart(room, other);
			}
		}
		if (this.#rooms.get(room.id) !== room) return null;
		if (room.peers.size >= MAX_PEOPLE) fail('too-many');
		// As many people as the host's uplink allows, and no more. A client
		// that came back as its own member was counted out just above.
		if (this.counts.people >= this.#maxPeople) {
			this.#log('refused a hello: voice is full');
			fail('full');
		}
		const peer: Peer = {
			id: randomBytes(9).toString('base64url'),
			identity,
			// Whatever the service closes the socket with is the code it left by.
			transport: {
				send: (text) => transport.send(text),
				close: (code, why) => {
					peer.closed ??= code;
					transport.close(code, why);
				}
			},
			leaf: null,
			send: null,
			recv: null,
			producer: null,
			consumers: new Map(),
			status: { muted: false, deafened: false },
			joined: this.#now(),
			closed: null
		};
		const peers = [...room.peers.values()].map((other) => room.info(other));
		room.peers.set(peer.id, peer);
		room.most = Math.max(room.most, room.peers.size);
		this.#log(`room ${room.number}: someone joined (${room.peers.size} in voice)`);
		this.#count('joins');
		const welcome: Requests['hello']['response'] = {
			v: VOICE_PROTOCOL,
			peer: peer.id,
			member: identity.member,
			publicRef: identity.publicRef,
			service: toBase64(room.delivery.servicePublicKey),
			group: toBase64(room.delivery.groupId),
			groupInfo: room.groupInfo(),
			routerRtpCapabilities: withoutAudioLevel(room.router.rtpCapabilities),
			peers,
			silenced: this.#silencedUntil(room, peer)
		};
		if (welcome.silenced) this.#liftLater(room, peer, welcome.silenced);
		return { room, peer, welcome };
	}

	// Someone's socket closed, or another took their member number: their audio stops,
	// everyone hears so, and the group is asked to remove their leaf. The last
	// to leave closes the room.
	async #depart(room: Room, peer: Peer): Promise<void> {
		if (room.peers.get(peer.id) !== peer) return;
		room.peers.delete(peer.id);
		clearTimeout(this.#lifts.get(peer));
		this.#lifts.delete(peer);
		// Their audio ends for everyone now, before anyone hears they left, rather
		// than whenever mediasoup reports the producer closed.
		if (peer.producer) {
			for (const other of room.peers.values()) {
				for (const consumer of [...other.consumers.values()]) {
					if (consumer.producerId !== peer.producer.id) continue;
					other.consumers.delete(consumer.id);
					consumer.close();
					room.tell(other, { notice: 'consumer.closed', consumer: consumer.id });
				}
			}
		}
		peer.send?.close();
		peer.recv?.close();
		room.tellAll({ notice: 'left', peer: peer.id });
		// How long they were in and how their socket closed, nobody named (P6.2):
		// RiverMind found its two-iPhone bug from exactly this timing.
		const code = peer.closed === null ? 'none' : String(peer.closed);
		this.#tally.left[code] = (this.#tally.left[code] ?? 0) + 1;
		const lasted = Math.max(0, this.#now() - peer.joined).toFixed(1);
		this.#log(
			`room ${room.number}: someone left after ${lasted} s, code ${code} (${room.peers.size} in voice)`
		);
		if (room.peers.size === 0) {
			this.#shut(room);
			return;
		}
		if (peer.leaf === null) return;
		// With nobody left in the group, it is gone: the next to join makes a new one.
		if (![...room.peers.values()].some((one) => one.leaf !== null)) {
			room.delivery.close();
			return;
		}
		const proposal = await room.delivery.remove(peer.leaf);
		if (proposal) room.tellAll({ notice: 'mls', message: toBase64(proposal) });
	}

	async #request(room: Room, peer: Peer, message: Request, reply: Reply): Promise<void> {
		switch (message.type) {
			case 'group.create': {
				if (peer.leaf !== null) fail('bad-request');
				const groupInfo = fromBase64(message.groupInfo) ?? fail('malformed');
				const outcome = await room.delivery.open(groupInfo, peer.identity);
				if (!outcome.accepted) fail(outcome.refusal, room.groupInfo());
				peer.leaf = (outcome as Accepted).joined!.leaf;
				reply({ epoch: 0, leaf: peer.leaf });
				return;
			}
			case 'group.commit': {
				const commit = fromBase64(message.commit) ?? fail('malformed');
				const groupInfo = fromBase64(message.groupInfo) ?? fail('malformed');
				const outcome = await room.delivery.submit(commit, groupInfo, peer.identity, peer.leaf);
				if (!outcome.accepted) fail(outcome.refusal, room.groupInfo());
				await this.#accepted(room, peer, commit, outcome as Accepted, reply);
				return;
			}
			case 'group.refuse': {
				const epoch = message.epoch;
				if (!Number.isSafeInteger(epoch) || epoch < 1) fail('bad-request');
				if (peer.leaf === null) fail('not-allowed');
				reply({});
				await this.#refused(room, peer, BigInt(epoch));
				return;
			}
			case 'transport.create': {
				const direction = message.direction;
				if (direction !== 'send' && direction !== 'recv') fail('bad-request');
				if (peer[direction]) fail('too-many');
				const transport = await room.router.createWebRtcTransport({
					webRtcServer: room.slot.server,
					enableUdp: true,
					enableTcp: true,
					preferUdp: true
				});
				peer[direction] = transport;
				transport.on('listenserverclose', () => {
					if (peer[direction] === transport) peer[direction] = null;
				});
				// A connection that fails or loses its path is counted, never whose (P6.2).
				transport.on('icestatechange', (state) => {
					if (state === 'disconnected') this.#count('paths_lost');
				});
				transport.on('dtlsstatechange', (state) => {
					if (state === 'failed') this.#count('dtls_failed');
				});
				reply({
					transport: transport.id,
					iceParameters: transport.iceParameters,
					iceCandidates: transport.iceCandidates,
					dtlsParameters: transport.dtlsParameters
				});
				return;
			}
			case 'transport.connect': {
				const transport = this.#transport(peer, message.transport);
				if (!isObject(message.dtlsParameters)) fail('bad-request');
				await transport.connect({
					dtlsParameters: message.dtlsParameters as unknown as ms.DtlsParameters
				});
				reply({});
				return;
			}
			case 'transport.restart': {
				// The client lost its path to the media server: new ICE credentials,
				// and everything on the transport stands.
				const transport = this.#transport(peer, message.transport);
				this.#count('ice_restarts');
				reply({ iceParameters: await transport.restartIce() });
				return;
			}
			case 'produce': {
				const transport = this.#transport(peer, message.transport);
				if (transport !== peer.send) fail('bad-request');
				if (peer.producer) fail('too-many');
				// Audio leaves a client only sealed under a key of the group, so a
				// client sends nothing until it is in it.
				if (peer.leaf === null) fail('not-allowed');
				// Someone silenced is heard by nobody.
				if (this.#silencedUntil(room, peer) !== null) fail('not-allowed');
				const paused = message.paused ?? false;
				if (typeof paused !== 'boolean') fail('bad-request');
				// At most speakerCap send at once (Q-5, Q-15); the rest listen until one stops.
				if (!paused && room.speakers >= speakerCap(room.peers.size)) fail('too-many');
				const parameters = message.rtpParameters as unknown;
				if (!isObject(parameters)) fail('bad-request');
				const rtpParameters = parameters as unknown as ms.RtpParameters;
				// Audio levels on the wire would tell the server who is speaking.
				if (rtpParameters.headerExtensions?.some(({ uri }) => uri === AUDIO_LEVEL_URI)) {
					fail('not-allowed');
				}
				const producer = await transport.produce({ kind: 'audio', rtpParameters, paused });
				peer.producer = producer;
				producer.on('transportclose', () => {
					if (peer.producer === producer) peer.producer = null;
				});
				reply({ producer: producer.id });
				room.tellAll({ notice: 'producer', peer: room.info(peer) }, peer);
				return;
			}
			case 'producer.pause':
			case 'producer.resume': {
				const producer = peer.producer ?? fail('unknown');
				if (message.type === 'producer.resume' && producer.paused) {
					if (room.speakers >= speakerCap(room.peers.size)) fail('too-many');
				}
				await (message.type === 'producer.pause' ? producer.pause() : producer.resume());
				reply({});
				return;
			}
			case 'consume': {
				const transport = this.#transport(peer, message.transport);
				if (transport !== peer.recv) fail('bad-request');
				if (!isId(message.producer)) fail('bad-request');
				const owner = [...room.peers.values()].find((one) => one.producer?.id === message.producer);
				if (!owner || owner === peer) fail('unknown');
				// Either of two people who blocked the other never hears the other.
				if (this.#blocked(room, peer, owner)) fail('not-allowed');
				if (peer.consumers.size >= MAX_PEOPLE - 1) fail('too-many');
				for (const one of peer.consumers.values()) {
					if (one.producerId === message.producer) fail('too-many');
				}
				if (!isObject(message.rtpCapabilities)) fail('bad-request');
				const rtpCapabilities = message.rtpCapabilities as unknown as ms.RtpCapabilities;
				if (!room.router.canConsume({ producerId: message.producer, rtpCapabilities })) {
					fail('bad-request');
				}
				const consumer = await transport.consume({
					producerId: message.producer,
					rtpCapabilities,
					paused: true
				});
				peer.consumers.set(consumer.id, consumer);
				consumer.on('producerclose', () => {
					// Unless the service closed it first, as a departure or a block does.
					if (!peer.consumers.delete(consumer.id)) return;
					if (room.peers.get(peer.id) === peer) {
						room.tell(peer, { notice: 'consumer.closed', consumer: consumer.id });
					}
				});
				consumer.on('transportclose', () => peer.consumers.delete(consumer.id));
				reply({
					consumer: consumer.id,
					producer: message.producer,
					rtpParameters: consumer.rtpParameters
				});
				return;
			}
			case 'consumer.pause':
			case 'consumer.resume': {
				if (!isId(message.consumer)) fail('bad-request');
				const consumer = peer.consumers.get(message.consumer) ?? fail('unknown');
				await (message.type === 'consumer.pause' ? consumer.pause() : consumer.resume());
				reply({});
				return;
			}
			case 'status': {
				const { muted, deafened, listening = false } = message;
				if (
					typeof muted !== 'boolean' ||
					typeof deafened !== 'boolean' ||
					typeof listening !== 'boolean'
				) {
					fail('bad-request');
				}
				const changed =
					muted !== peer.status.muted ||
					deafened !== peer.status.deafened ||
					listening !== (peer.status.listening ?? false);
				// `listening` is named only while true.
				peer.status = listening ? { muted, deafened, listening } : { muted, deafened };
				reply({});
				if (changed) room.tellAll({ notice: 'peer', peer: room.info(peer) }, peer);
				return;
			}
		}
		fail('bad-request');
	}

	#transport(peer: Peer, id: unknown): ms.WebRtcTransport {
		if (!isId(id)) fail('bad-request');
		return [peer.send, peer.recv].find((one) => one?.id === id) ?? fail('unknown');
	}

	// A commit the service accepted. Everyone else applies it; its author hears
	// it was accepted; then everyone, the author and a newcomer included, gets
	// the removals still wanted, which nobody can carry out without having seen.
	async #accepted(
		room: Room,
		peer: Peer,
		commit: Uint8Array,
		outcome: Accepted,
		reply: Reply
	): Promise<void> {
		const stale = outcome.joined ? peer.leaf : null;
		if (outcome.joined) peer.leaf = outcome.joined.leaf;
		room.tellAll({ notice: 'mls', message: toBase64(commit) }, peer);
		reply({ epoch: Number(outcome.epoch), leaf: outcome.joined?.leaf ?? null });
		for (const proposal of outcome.proposals) {
			room.tellAll({ notice: 'mls', message: toBase64(proposal) });
		}
		// A client that joined again on the same socket leaves its old leaf behind.
		if (stale !== null) {
			const proposal = await room.delivery.remove(stale);
			if (proposal) room.tellAll({ notice: 'mls', message: toBase64(proposal) });
		}
		if (outcome.joined && peer.producer) {
			room.tellAll({ notice: 'producer', peer: room.info(peer) }, peer);
		}
		// The commit removed someone still connected: they are out of the group.
		for (const leaf of outcome.removed) {
			for (const one of [...room.peers.values()]) {
				if (one.leaf === leaf) {
					one.leaf = null;
					one.transport.close(CLOSE.removed, 'removed from the group');
					await this.#depart(room, one);
				}
			}
		}
	}

	// A member refused the newcomer's commit that started `epoch`. Only the
	// members of the epoch before it count, the newcomer and anyone who joined
	// after left out. Once more than half of those still here refuse it, the
	// group goes back to that epoch: the members never left it, and nobody who
	// shares their Room Secret would have made that commit. The newcomer is told
	// their secret does not match; anyone who joined on top of it comes back.
	async #refused(room: Room, peer: Peer, epoch: bigint): Promise<void> {
		const join = room.delivery.joinAt(epoch);
		if (!join || peer.leaf === join.joined.leaf) return;
		const before = new Set(join.before.roster.map(({ leaf }) => leaf));
		if (!before.has(peer.leaf!)) return;
		for (const key of room.refusals.keys()) {
			if (!room.delivery.joinAt(key)) room.refusals.delete(key);
		}
		const votes = room.refusals.get(epoch) ?? new Set<number>();
		room.refusals.set(epoch, votes.add(peer.leaf!));
		const voters = [...room.peers.values()].filter(
			(one) => one.leaf !== null && before.has(one.leaf) && one.leaf !== join.joined.leaf
		);
		const refusing = voters.filter((one) => votes.has(one.leaf!)).length;
		if (refusing * 2 <= voters.length) return;
		const roster = room.delivery.rollBack(epoch);
		if (!roster) return;
		for (const key of room.refusals.keys()) if (key >= epoch) room.refusals.delete(key);
		this.#log(`room ${room.number}: a join was refused by its members; back to the epoch before`);
		const kept = new Set(roster.map(({ leaf }) => leaf));
		for (const one of [...room.peers.values()]) {
			if (one.leaf === null || kept.has(one.leaf)) continue;
			const refused = one.leaf === join.joined.leaf;
			one.leaf = null;
			if (refused) one.transport.close(CLOSE.mismatch, 'the Room Secret does not match');
			else one.transport.close(CLOSE.restarting, 'the group went back an epoch');
			await this.#depart(room, one);
		}
		// Whoever held a leaf of the epoch gone back to and is no longer here is
		// to be removed again: their removal may have been carried out by a
		// commit now dropped.
		const held = new Set([...room.peers.values()].map((one) => one.leaf));
		for (const { leaf } of roster) {
			if (held.has(leaf)) continue;
			const proposal = await room.delivery.remove(leaf);
			if (proposal) room.tellAll({ notice: 'mls', message: toBase64(proposal) });
		}
	}

	// When this person may speak again, in milliseconds, or null if they may now.
	#silencedUntil(room: Room, peer: Peer): number | null {
		const until = this.#allowed.get(room.id)?.silenced.get(peer.identity.publicRef);
		return until !== undefined && until > this.#now() * 1000 ? until : null;
	}

	// Stop someone's audio for everyone, and tell their client until when.
	async #silence(room: Room, peer: Peer, until: number): Promise<void> {
		const producer = peer.producer;
		if (producer) {
			peer.producer = null;
			for (const other of room.peers.values()) {
				for (const consumer of [...other.consumers.values()]) {
					if (consumer.producerId !== producer.id) continue;
					other.consumers.delete(consumer.id);
					consumer.close();
					room.tell(other, { notice: 'consumer.closed', consumer: consumer.id });
				}
			}
			producer.close();
			room.tellAll({ notice: 'peer', peer: room.info(peer) }, peer);
		}
		room.tell(peer, { notice: 'silenced', until });
		this.#liftLater(room, peer, until);
		this.#log(`room ${room.number}: someone is silenced`);
	}

	// When a silence ends, the client hears it may speak again.
	#liftLater(room: Room, peer: Peer, until: number): void {
		clearTimeout(this.#lifts.get(peer));
		const timer = setTimeout(
			() => {
				this.#lifts.delete(peer);
				if (room.peers.get(peer.id) !== peer || this.#silencedUntil(room, peer) !== null) return;
				room.tell(peer, { notice: 'silenced', until: null });
			},
			Math.max(0, until - this.#now() * 1000) + 50
		);
		timer.unref?.();
		this.#lifts.set(peer, timer);
	}

	#blocked(room: Room, a: Peer, b: Peer): boolean {
		const allowed = this.#allowed.get(room.id);
		return allowed?.blocks.has(pairKey(a.identity.publicRef, b.identity.publicRef)) ?? false;
	}

	// The room server's list of who may be in a room's voice (members.ts).
	// Anyone in the room the list no longer names is taken out at once, and the
	// group is asked to remove their leaf; anyone now blocked by or blocking
	// someone stops hearing them. False when the list is older than one applied.
	async members(list: MemberList): Promise<boolean> {
		const known = this.#allowed.get(list.room);
		if (known && list.at <= known.at) return false;
		const allowed: Allowed = {
			at: list.at,
			members: new Set(list.members.map(memberKey)),
			blocks: new Set(list.blocks.map(([a, b]) => pairKey(a, b))),
			silenced: new Map(list.silenced)
		};
		const before = known?.silenced ?? new Map<string, number>();
		this.#allowed.set(list.room, allowed);
		for (const [id, one] of this.#allowed) {
			if (one.members.size === 0 && one.at < list.at - EMPTY_KEPT_MS) this.#allowed.delete(id);
		}
		const room = this.#rooms.get(list.room);
		if (!room) return true;
		await room.serial(async () => {
			for (const peer of [...room.peers.values()]) {
				if (allowed.members.has(memberKey(peer.identity))) continue;
				peer.transport.close(CLOSE.removedFromRoom, 'no longer a member of the room');
				await this.#depart(room, peer);
			}
			for (const peer of room.peers.values()) {
				for (const consumer of [...peer.consumers.values()]) {
					const owner = [...room.peers.values()].find(
						(one) => one.producer?.id === consumer.producerId
					);
					if (!owner || !this.#blocked(room, peer, owner)) continue;
					consumer.close();
					peer.consumers.delete(consumer.id);
					room.tell(peer, { notice: 'consumer.closed', consumer: consumer.id });
				}
			}
			// Someone newly silenced stops being heard at once, or for longer; someone
			// a moderator lets speak again may.
			const now = this.#now() * 1000;
			for (const peer of [...room.peers.values()]) {
				const until = this.#silencedUntil(room, peer);
				const was = before.get(peer.identity.publicRef);
				if (until !== null && until !== was) {
					await this.#silence(room, peer, until);
				} else if (until === null && was !== undefined && was > now) {
					clearTimeout(this.#lifts.get(peer));
					this.#lifts.delete(peer);
					room.tell(peer, { notice: 'silenced', until: null });
				}
			}
		});
		return true;
	}

	// A media worker died, and every Router on it. Nothing of those rooms can
	// be carried on: their people are sent away as for a restart, and come back
	// by themselves into a new room and a new group, on the least-loaded worker.
	// Rooms on the other workers go on. The rooms' member lists stand.
	#mediaDied(slot: Slot): void {
		this.#count('media_deaths');
		const ended = this.#end('the media server is starting again', (room) => room.slot === slot);
		this.#log(
			`media worker ${slot.index} died with ${ended.rooms} rooms open and ${ended.people} in voice`
		);
	}

	// Rooms end now (every one, or those `which` picks), and each of their
	// sockets is told the service is restarting.
	#end(
		why: string,
		which: (room: Room) => boolean = () => true
	): { rooms: number; people: number } {
		const ended = { rooms: 0, people: 0 };
		for (const room of [...this.#rooms.values()]) {
			if (!which(room)) continue;
			const peers = [...room.peers.values()];
			ended.rooms += 1;
			ended.people += peers.length;
			// Emptied first: each socket's departure then finds nothing left to do.
			room.peers.clear();
			for (const peer of peers) {
				clearTimeout(this.#lifts.get(peer));
				this.#lifts.delete(peer);
				peer.transport.close(CLOSE.restarting, why);
			}
			room.delivery.close();
			room.router.close();
			this.#rooms.delete(room.id);
		}
		return ended;
	}

	// The media server's listener started again: every transport, producer and consumer is gone.
	#reset(): void {
		for (const room of this.#rooms.values()) {
			for (const peer of room.peers.values()) {
				peer.send = null;
				peer.recv = null;
				peer.producer = null;
				peer.consumers.clear();
				room.tell(peer, { notice: 'media.reset' });
			}
		}
		this.#log(`the media server started again, with ${this.counts.rooms} rooms open`);
	}

	// Stop: every socket is told the service is restarting.
	close(): void {
		this.#closing = true;
		this.#end('the voice service is restarting');
	}
}
