/**
 * The room server (P2.1): every running room, how people get in and out, and
 * what each change tells the room's sockets and the voice service.
 *
 * **Making a room.** `POST /api/rooms` makes a room in one of the three
 * modes (D-4) with a permanent invite; `POST /api/rooms/quick` makes a Drop a
 * Line call, an ephemeral room of two whose one-time invite the first person
 * to join through uses up, and which rings until they do. The maker is
 * admitted and joins by the room's id. A room nobody joins within
 * {@link UNJOINED_MS} closes.
 *
 * **Ephemeral and persistent (D-6).** An ephemeral room and its invites are in
 * memory alone and write no row. A Persistent Channel is kept by the
 * {@link RoomStore}: the first join through one of its invites after a
 * restart loads it, each join keeps it 30 more days (Q-9), and the daily tidy
 * removes it after 30 days unused.
 *
 * **Invites (P2.2).** A member may make more ways in (`POST
 * /api/rooms/{id}/invites`): links that expire, that let so many people in,
 * or one, each with a spoken code if asked (`invites.ts`). The host may revoke
 * one, or rotate them all into one new link; either works at once and puts
 * nobody out. These run through the room's queue, so a join and a revocation
 * never cross. A spoken code is short, so each guest and each network may
 * try only so many (`#mayTrySpoken`).
 *
 * **Burn on empty.** When the last member leaves, an ephemeral room closes at
 * once: its invites stop working and the voice service drops it. When their
 * socket drops instead (a reload, a network change, a ping missed), the room
 * waits {@link EMPTY_GRACE_MS} for them to come back first (Q-16). A
 * persistent channel that empties leaves memory the same way and stays
 * stored.
 *
 * **On the socket.** After the hello a socket sends `join` (by an invite's
 * code, or by the room's id if the room admitted the guest before) and
 * `leave`. Every change to a room goes through its runner's queue
 * (`runner.ts`) and, once settled, sends every socket in it a `room` message
 * with its whole state, and the voice service its new member list when its
 * people changed (`api/voice.ts`, which sends it until it arrives).
 *
 * **The floor (P2.3).** In a Walkie-Talkie channel a member's socket sends
 * `floor.claim` when its key goes down and `floor.release` when it comes up;
 * the room's host may send `floor.break_in` and `floor.policy`. A claim is
 * answered on that socket alone, `floor.granted` or `floor.busy`; every socket
 * in the room hears `floor.state` when the floor changes, and the holder's
 * sockets `floor.revoked` when the server takes it back. The server arms the
 * holder's transmission timer (`floor.ts`) and frees the floor when it runs
 * out, so a stuck key never locks a channel.
 */
import type * as p from '../../protocol-v1.ts';
import { publicRef, sameText } from '../api/auth.ts';
import { RequestError, HttpError } from '../api/errors.ts';
import type { GuestRecord, GuestStore } from '../api/guests.ts';
import {
	INVITE_LIFETIMES,
	inviteLink,
	INVITES_PER_ROOM,
	lookupHash,
	MAX_INVITE_USES,
	MemoryInvites,
	newInvite,
	usable,
	type InvitePolicy,
	type InviteRecord
} from '../api/invites.ts';
import { Limiters, UNLIMITED } from '../api/limits.ts';
import { RoomRequest } from '../api/protocol.ts';
import type { Attached } from '../api/site.ts';
import type { Connection, RoomHandler } from '../api/socket.ts';
import { describe, Invalid, parse } from '../api/validate.ts';
import type { Voice, VoiceGrantResponse } from '../api/voice.ts';
import type { RoomMode } from '../db/schema.ts';
import { DEFAULT_FLOOR, FLOOR_SECONDS_RULE, isFloorSeconds } from './floor.ts';
import { isRoomId, newRoomId, RoomError, roomName, type Room, type RoomSettings } from './room.ts';
import { RoomClosed, RoomRunner, type RoomChanges } from './runner.ts';
import { CHANNEL_SECONDS, type RoomStore, type StoredInvite } from './store.ts';

/** How long a room whose last socket dropped waits for its people to come back (Q-16). */
export const EMPTY_GRACE_MS = 20_000;
/** How long a new room waits for its first member. */
export const UNJOINED_MS = 120_000;
/** The most rooms in memory at once: a bound on what the server holds. */
export const MAX_ROOMS = 2000;
/** The most rooms one guest is in at once. */
export const ROOMS_PER_GUEST = 4;

export const NOT_FOUND_MESSAGE =
	'That room is not open: it may have ended, or its link was used or is wrong.';
export const BUSY_MESSAGE = 'The server holds as many rooms as it can. Try again in a while.';
export const TOO_MANY_ROOMS_MESSAGE = 'You are in too many rooms at once: leave one first.';
export const NO_VOICE_MESSAGE = 'Voice is not available on this server.';
export const NOT_MEMBER_MESSAGE = 'Only members of the room can join its voice.';
export const NOT_IN_ROOM_MESSAGE = 'You are not in that room.';
export const NOT_WALKIE_MESSAGE = 'Only a Walkie-Talkie channel has a floor.';
export const ONLY_HOST_MESSAGE = 'Only the host of the room can do that.';
export const TOO_MANY_SPOKEN_MESSAGE = 'Too many channel codes tried: wait a minute and try again.';
export const TOO_MANY_INVITES_MESSAGE = `A room holds at most ${INVITES_PER_ROOM} links that work: revoke one first.`;
export const DIRECT_INVITE_MESSAGE = 'A Drop a Line call has its one link.';
export const NO_INVITE_MESSAGE = 'That room has no such link.';

export interface RoomsLog {
	error(line: string): void;
}

export interface RoomsOptions {
	/** Where Persistent Channels are kept. */
	store: RoomStore;
	/** Who a guest now is: their callsign, or null once they burned their identity. */
	guests: GuestStore;
	/** The voice service's side, or null when this server has none. */
	voice?: Voice | null;
	/** The wall clock in seconds since the epoch. */
	clock: () => number;
	emptyGraceMs?: number;
	unjoinedMs?: number;
	maxRooms?: number;
	roomsPerGuest?: number;
	/** How long one second of a floor's transmission timer lasts, in milliseconds (1000; tests shorten it). */
	floorSecondMs?: number;
	/** The limits on spoken codes tried (the site's; none if left out). */
	limiters?: Limiters;
	log?: RoomsLog;
}

const notFound = () => new RequestError('not_found', NOT_FOUND_MESSAGE);
const notInRoom = () => new RequestError('not_found', NOT_IN_ROOM_MESSAGE);

type FloorRequest =
	p.FloorClaimMessage | p.FloorReleaseMessage | p.FloorBreakInMessage | p.FloorPolicyMessage;

/** How a join gets in: through an invite, or by the room's id. */
type Way =
	{ by: 'id' } | { by: 'memory'; invite: InviteRecord } | { by: 'store'; invite: StoredInvite };

export class Rooms implements RoomHandler {
	readonly #store: RoomStore;
	readonly #guests: GuestStore;
	readonly #voice: Voice | null;
	readonly #clock: () => number;
	readonly #emptyGraceMs: number;
	readonly #unjoinedMs: number;
	readonly #maxRooms: number;
	readonly #roomsPerGuest: number;
	readonly #floorSecondMs: number;
	readonly #limiters: Limiters;
	readonly #log: RoomsLog;
	readonly #runners = new Map<string, RoomRunner>();
	readonly #invites = new MemoryInvites();
	/** Guest id -> the rooms they are a member of. */
	readonly #memberOf = new Map<string, Set<string>>();
	/** Socket -> the rooms it is in. */
	readonly #socketsIn = new Map<Attached, Set<string>>();
	readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
	/** Room id -> the timer of the floor holder's turn, and which turn it is. */
	readonly #floorTimers = new Map<string, { turn: number; timer: ReturnType<typeof setTimeout> }>();

	constructor(options: RoomsOptions) {
		this.#store = options.store;
		this.#guests = options.guests;
		this.#voice = options.voice ?? null;
		this.#clock = options.clock;
		this.#emptyGraceMs = options.emptyGraceMs ?? EMPTY_GRACE_MS;
		this.#unjoinedMs = options.unjoinedMs ?? UNJOINED_MS;
		this.#maxRooms = options.maxRooms ?? MAX_ROOMS;
		this.#roomsPerGuest = options.roomsPerGuest ?? ROOMS_PER_GUEST;
		this.#floorSecondMs = options.floorSecondMs ?? 1000;
		this.#limiters = options.limiters ?? new Limiters(UNLIMITED);
		this.#log = options.log ?? { error: (line) => console.error(line) };
	}

	/** How many rooms are in memory. */
	get size(): number {
		return this.#runners.size;
	}

	/** The running room with this id (for tests). */
	room(id: string): Room | null {
		return this.#runners.get(id)?.room ?? null;
	}

	/**
	 * `POST /api/rooms`: a room in `mode`, ephemeral or persistent, with a
	 * permanent invite; a Walkie-Talkie channel shares the air by `floor`, or
	 * by the default (Q-18).
	 */
	create(
		guest: GuestRecord,
		mode: RoomMode,
		persistent: boolean,
		floor: p.FloorPolicy | null = null
	): Promise<p.CreateRoomResponse> {
		if (floor && !isFloorSeconds(floor.seconds)) {
			throw new HttpError(400, `Invalid request: floor.seconds: ${FLOOR_SECONDS_RULE}`);
		}
		return this.#make(guest, { mode, persistent, direct: false, floor: floor ?? DEFAULT_FLOOR });
	}

	/** `POST /api/rooms/quick`: Drop a Line, a call of two that rings until the other joins. */
	quick(guest: GuestRecord): Promise<p.CreateRoomResponse> {
		return this.#make(guest, {
			mode: 'call',
			persistent: false,
			direct: true,
			floor: DEFAULT_FLOOR
		});
	}

	async #make(
		guest: GuestRecord,
		kind: { mode: RoomMode; persistent: boolean; direct: boolean; floor: p.FloorPolicy }
	): Promise<p.CreateRoomResponse> {
		if (this.#runners.size >= this.#maxRooms) {
			throw new HttpError(503, BUSY_MESSAGE, { 'retry-after': '60' });
		}
		const settings: RoomSettings = {
			id: newRoomId(),
			name: roomName(),
			...kind,
			floor: { ...kind.floor },
			expiresAt: kind.persistent ? Math.ceil(this.#clock()) + CHANNEL_SECONDS : null
		};
		// Drop a Line's link lets one person in; every other room's lasts as long as the room.
		const made = newInvite(
			settings.id,
			{ expiresIn: null, maxUses: kind.direct ? 1 : null },
			false,
			this.#clock()
		);
		if (kind.persistent) await this.#store.create(settings, made.record);
		else this.#invites.add(made.record);
		const runner = this.#open(settings);
		runner.room.admitted.add(guest.guestId);
		runner.room.maker = guest.guestId;
		this.#schedule(runner, this.#unjoinedMs);
		return {
			room: runner.room.view(this.#now()),
			invite: inviteLink(made.record, made.code, made.spoken)
		};
	}

	/**
	 * `POST /api/rooms/{id}/invites`: a member makes another way in (P2.2), a
	 * link that lasts as long as the room, or until a time, or for so many
	 * people, with a spoken code if asked. A Drop a Line call has its one link.
	 */
	async invite(
		guestId: string,
		roomId: string,
		asked: p.CreateInviteRequest
	): Promise<p.InviteLink> {
		const policy = invitePolicy(asked);
		return this.#inRoom(guestId, roomId, false, async (room) => {
			if (room.settings.direct) throw new HttpError(403, DIRECT_INVITE_MESSAGE);
			const now = this.#clock();
			const live = room.settings.persistent
				? await this.#store.liveInvites(room.id, now)
				: this.#invites.ofRoom(room.id, now).length;
			if (live >= INVITES_PER_ROOM) throw new HttpError(409, TOO_MANY_INVITES_MESSAGE);
			const made = newInvite(room.id, policy, asked.spoken, now);
			if (room.settings.persistent) await this.#store.addInvite(made.record);
			else this.#invites.add(made.record);
			return inviteLink(made.record, made.code, made.spoken);
		});
	}

	/**
	 * `DELETE /api/rooms/{id}/invites/{invite}`: the host revokes one link. It
	 * stops working at once; nobody already in the room leaves.
	 */
	async revokeInvite(guestId: string, roomId: string, id: string): Promise<void> {
		await this.#inRoom(guestId, roomId, true, async (room) => {
			const revoked = room.settings.persistent
				? await this.#store.revoke(room.id, id)
				: this.#invites.revoke(room.id, id, this.#clock());
			if (!revoked) throw new HttpError(404, NO_INVITE_MESSAGE);
		});
	}

	/**
	 * `POST /api/rooms/{id}/invites/rotate`: the host replaces every link of
	 * the room with one new permanent link. The old ones stop working at once;
	 * nobody already in the room leaves, and whoever the room admitted may
	 * still come back by its id.
	 */
	async rotate(guestId: string, roomId: string, spoken: boolean): Promise<p.InviteLink> {
		return this.#inRoom(guestId, roomId, true, async (room) => {
			if (room.settings.direct) throw new HttpError(403, DIRECT_INVITE_MESSAGE);
			const made = newInvite(room.id, { expiresIn: null, maxUses: null }, spoken, this.#clock());
			if (room.settings.persistent) {
				await this.#store.rotate(room.id, made.record);
			} else {
				this.#invites.forgetRoom(room.id);
				this.#invites.add(made.record);
			}
			return inviteLink(made.record, made.code, made.spoken);
		});
	}

	/** Work on a running room in its queue, for one of its members (or its host alone). */
	async #inRoom<T>(
		guestId: string,
		roomId: string,
		host: boolean,
		work: (room: Room) => Promise<T>
	): Promise<T> {
		const runner = isRoomId(roomId) ? this.#runners.get(roomId) : undefined;
		if (!runner) throw new HttpError(404, NOT_IN_ROOM_MESSAGE);
		try {
			return await runner.change(async (room) => {
				if (!room.members.has(guestId)) throw new HttpError(404, NOT_IN_ROOM_MESSAGE);
				if (host && room.host?.guestId !== guestId) throw new HttpError(403, ONLY_HOST_MESSAGE);
				return work(room);
			});
		} catch (failure) {
			if (failure instanceof RoomClosed) throw new HttpError(404, NOT_IN_ROOM_MESSAGE);
			throw failure;
		}
	}

	#open(settings: RoomSettings): RoomRunner {
		const runner = new RoomRunner(settings);
		runner.listen((changed, changes) => this.#tell(changed, changes));
		this.#runners.set(settings.id, runner);
		return runner;
	}

	/** The wall clock in milliseconds since the epoch. */
	#now(): number {
		return this.#clock() * 1000;
	}

	/**
	 * After a change: every socket in the room hears its state (which carries
	 * the floor), or the floor alone when only it changed; the voice service
	 * hears its people.
	 */
	#tell(runner: RoomRunner, changes: RoomChanges): void {
		const room = runner.room;
		if (changes.state) {
			const message: p.RoomMessage = { type: 'room', room: room.view(this.#now()) };
			for (const socket of room.sockets()) socket.send(message);
		} else if (changes.floor && room.walkie) {
			const message: p.FloorStateMessage = {
				type: 'floor.state',
				room: room.id,
				floor: room.floor.view(this.#now())
			};
			for (const socket of room.sockets()) socket.send(message);
		}
		if (changes.floor) this.#timeFloor(runner);
		// Not awaited: lists for a room leave in the order they are made, and
		// a voice service that is away holds up no room.
		if (changes.people) void this.#voice?.update(room.id, room.people());
	}

	// The socket's messages after the hello.

	async handle(connection: Connection, message: Record<string, unknown>): Promise<void> {
		let request: p.JoinMessage | p.LeaveMessage | FloorRequest;
		try {
			request = parse(RoomRequest, message);
		} catch (failure) {
			if (!(failure instanceof Invalid)) throw failure;
			throw new RequestError('bad_request', `Invalid message: ${describe(failure.issues[0])}`);
		}
		if (request.type === 'join') await this.#join(connection, request);
		else if (request.type === 'leave') await this.#leave(connection, request.room);
		else await this.#floor(connection, request);
	}

	/** A floor message from a socket in a Walkie-Talkie channel (P2.3). */
	async #floor(connection: Connection, request: FloorRequest): Promise<void> {
		const runner = this.#runners.get(request.room);
		const guestId = connection.guest.guestId;
		if (!runner || !this.#socketsIn.get(connection)?.has(request.room)) throw notInRoom();
		try {
			await runner.change(async (room) => {
				const member = room.members.get(guestId);
				if (!member || !member.sockets.has(connection)) throw notInRoom();
				if (!room.walkie) throw new RequestError('bad_request', NOT_WALKIE_MESSAGE);
				const now = this.#now();
				switch (request.type) {
					case 'floor.claim': {
						const claim = room.floor.claim(guestId, member.member, connection, now);
						if (claim.granted) {
							connection.send({
								type: 'floor.granted',
								room: room.id,
								left_ms: claim.holder ? Math.max(0, Math.round(claim.holder.until - now)) : null
							});
						} else {
							connection.send({ type: 'floor.busy', room: room.id, holder: claim.holder.member });
						}
						return;
					}
					case 'floor.release':
						room.floor.release(guestId);
						return;
					case 'floor.break_in': {
						if (room.host?.guestId !== guestId) {
							throw new RequestError('not_allowed', ONLY_HOST_MESSAGE);
						}
						const { holder, lost } = room.floor.breakIn(guestId, member.member, connection, now);
						if (lost) this.#revoke(room, lost.guestId, 'break_in');
						connection.send({
							type: 'floor.granted',
							room: room.id,
							left_ms: holder ? Math.max(0, Math.round(holder.until - now)) : null
						});
						return;
					}
					case 'floor.policy': {
						if (room.host?.guestId !== guestId) {
							throw new RequestError('not_allowed', ONLY_HOST_MESSAGE);
						}
						if (!isFloorSeconds(request.seconds)) {
							throw new RequestError(
								'bad_request',
								`Invalid message: seconds: ${FLOOR_SECONDS_RULE}`
							);
						}
						const policy: p.FloorPolicy = { control: request.control, seconds: request.seconds };
						const same =
							policy.control === room.floor.policy.control &&
							policy.seconds === room.floor.policy.seconds;
						if (same) return;
						// Stored first: a failed write leaves the room as it was.
						if (room.settings.persistent) await this.#store.setFloor(room.id, policy);
						room.floor.setPolicy(policy);
						room.settings.floor = { ...policy };
						return;
					}
				}
			});
		} catch (failure) {
			if (failure instanceof RoomClosed) throw notInRoom();
			throw failure;
		}
	}

	/** Tell a guest's sockets in the room that the floor is no longer theirs. */
	#revoke(room: Room, guestId: string, reason: p.FloorRevokedReason): void {
		const message: p.FloorRevokedMessage = { type: 'floor.revoked', room: room.id, reason };
		for (const socket of room.members.get(guestId)?.sockets ?? []) socket.send(message);
	}

	/**
	 * Keep the floor's timer on its holder's turn: armed for a new turn,
	 * stopped when nobody holds the floor. When it runs out, the floor is
	 * taken back through the room's queue, if that turn still holds it.
	 */
	#timeFloor(runner: RoomRunner): void {
		const holder = runner.room.floor.holder;
		const armed = this.#floorTimers.get(runner.id);
		if (armed && armed.turn === holder?.turn) return;
		if (armed) clearTimeout(armed.timer);
		this.#floorTimers.delete(runner.id);
		if (!holder) return;
		const turn = holder.turn;
		const timer = setTimeout(() => {
			if (this.#floorTimers.get(runner.id)?.turn === turn) this.#floorTimers.delete(runner.id);
			runner
				.change((room) => {
					const lost = room.floor.expire(turn);
					if (lost) this.#revoke(room, lost.guestId, 'timeout');
				})
				.catch((failure: unknown) => {
					if (failure instanceof RoomClosed) return;
					this.#log.error(`Ending a turn on the floor failed (${(failure as Error).name})`);
				});
		}, runner.room.floor.policy.seconds * this.#floorSecondMs);
		timer.unref?.();
		this.#floorTimers.set(runner.id, { turn, timer });
	}

	#stopFloor(roomId: string): void {
		const armed = this.#floorTimers.get(roomId);
		if (armed) clearTimeout(armed.timer);
		this.#floorTimers.delete(roomId);
	}

	async #join(connection: Connection, request: p.JoinMessage, again = false): Promise<void> {
		if ((request.room === null) === (request.invite === null)) {
			throw new RequestError('bad_request', 'Join with a room or an invite: one of the two.');
		}
		const guestId = connection.guest.guestId;
		const guest = await this.#guests.get(guestId);
		if (guest === null) throw new RequestError('unauthorized', 'This identity was burned.');

		let runner: RoomRunner;
		let way: Way;
		if (request.room !== null) {
			const found = isRoomId(request.room) ? this.#runners.get(request.room) : undefined;
			if (!found || !found.room.admitted.has(guestId)) throw notFound();
			runner = found;
			way = { by: 'id' };
		} else {
			const code = request.invite as string;
			const asked = lookupHash(code);
			if (asked === null) throw notFound();
			// A spoken code is short: each guest, and each network, may try only so many.
			if (asked.spoken) this.#mayTrySpoken(connection);
			const kept = this.#invites.find(code, this.#clock());
			if (kept) {
				const found = this.#runners.get(kept.roomId);
				if (!found) throw notFound();
				runner = found;
				way = { by: 'memory', invite: kept };
			} else {
				const stored = await this.#store.findByInvite(asked.hash, asked.spoken, this.#clock());
				if (!stored) throw notFound();
				runner = this.#load(stored.room);
				way = { by: 'store', invite: stored.invite };
			}
		}

		const mine = this.#memberOf.get(guestId);
		if ((mine?.size ?? 0) >= this.#roomsPerGuest && !mine?.has(runner.id)) {
			throw new RequestError('rate_limited', TOO_MANY_ROOMS_MESSAGE);
		}

		try {
			await runner.change(async (room) => {
				const member = room.members.has(guestId);
				const admitted = room.admitted.has(guestId);
				if (way.by === 'id' && !admitted) throw notFound();
				if (!member && room.members.size >= room.capacity) {
					throw new RoomError(
						'room_full',
						room.settings.direct ? 'This call already has two people.' : 'This room is full.'
					);
				}
				// An invite counts once, for someone the room had not let in before.
				if (!admitted && way.by === 'memory') {
					if (!usable(way.invite, this.#clock())) throw notFound();
					this.#invites.use(way.invite, this.#clock());
				} else if (!admitted && way.by === 'store') {
					if (!(await this.#store.use(way.invite, this.#clock()))) throw notFound();
				}
				const added = room.join(guestId, guest.callsign, connection);
				this.#track(connection, guestId, room.id);
				this.#cancel(room.id);
				if (added && room.settings.persistent) {
					const expiresAt = Math.ceil(this.#clock()) + CHANNEL_SECONDS;
					await this.#store.touch(room.id, expiresAt);
					room.settings.expiresAt = expiresAt;
				}
				// Another socket of a member changes nothing the others see: it alone hears the room.
				if (!added) connection.send({ type: 'room', room: room.view(this.#now()) });
			});
		} catch (failure) {
			// A channel that emptied and left memory as this join waited is
			// loaded again: once.
			if (failure instanceof RoomClosed && way.by === 'store' && !again) {
				return this.#join(connection, request, true);
			}
			if (failure instanceof RoomClosed) throw notFound();
			if (failure instanceof RoomError) throw new RequestError(failure.code, failure.message);
			throw failure;
		}
	}

	/** Refuse a spoken code when its guest or their network has tried too many. */
	#mayTrySpoken(connection: Connection): void {
		const guest = this.#limiters.spoken.allow(`guest:${connection.guest.guestId}`);
		const network = this.#limiters.spokenNetwork.allow(`network:${connection.network}`);
		if (!guest || !network) throw new RequestError('rate_limited', TOO_MANY_SPOKEN_MESSAGE);
	}

	/**
	 * A Persistent Channel's runner: the running one, or loaded from the store.
	 * Synchronous, so two joins that found the channel at once share one runner.
	 */
	#load(settings: RoomSettings): RoomRunner {
		const running = this.#runners.get(settings.id);
		if (running && !running.closed) return running;
		if (this.#runners.size >= this.#maxRooms) throw new RequestError('rate_limited', BUSY_MESSAGE);
		const runner = this.#open(settings);
		// Closed again unless the join that loaded it gets in.
		this.#schedule(runner, this.#unjoinedMs);
		return runner;
	}

	async #leave(connection: Connection, roomId: string): Promise<void> {
		const runner = this.#runners.get(roomId);
		const guestId = connection.guest.guestId;
		if (!runner || !this.#memberOf.get(guestId)?.has(roomId)) throw notInRoom();
		try {
			await runner.change((room) => {
				for (const socket of room.leave(guestId)) {
					this.#untrack(socket, room.id);
					socket.send({ type: 'left', room: room.id, reason: 'left' });
				}
				this.#forgetMembership(guestId, room.id);
			});
		} catch (failure) {
			if (failure instanceof RoomClosed) throw notInRoom();
			throw failure;
		}
		// The last member left on purpose: the room burns now (D-6).
		await this.#closeIfEmpty(runner);
	}

	/** A socket closed: it leaves every room it was in, and its guest with it if it was their last there. */
	async closed(connection: Connection): Promise<void> {
		const ids = [...(this.#socketsIn.get(connection) ?? [])];
		this.#socketsIn.delete(connection);
		const guestId = connection.guest.guestId;
		for (const id of ids) {
			const runner = this.#runners.get(id);
			if (!runner) continue;
			try {
				await runner.change((room) => {
					if (room.drop(guestId, connection)) this.#forgetMembership(guestId, room.id);
				});
			} catch (failure) {
				if (!(failure instanceof RoomClosed)) throw failure;
				continue;
			}
			if (runner.room.empty) this.#schedule(runner, this.#emptyGraceMs);
		}
	}

	/**
	 * A guest burned their identity (D-3): out of every room at once, and
	 * never let in again by id. A room they leave empty closes now.
	 */
	async burned(guestId: string): Promise<void> {
		for (const runner of [...this.#runners.values()]) {
			let left = false;
			try {
				await runner.change((room) => {
					if (!room.admitted.has(guestId) && !room.members.has(guestId)) return;
					const sockets = room.forget(guestId);
					left = sockets.size > 0;
					for (const socket of sockets) this.#untrack(socket, room.id);
				});
			} catch (failure) {
				if (!(failure instanceof RoomClosed)) throw failure;
				continue;
			}
			if (left) await this.#closeIfEmpty(runner);
		}
		this.#memberOf.delete(guestId);
	}

	/** A guest took a new callsign: the rooms they are in show it. */
	async renamed(guestId: string, callsign: string): Promise<void> {
		for (const id of [...(this.#memberOf.get(guestId) ?? [])]) {
			try {
				await this.#runners.get(id)?.change((room) => room.rename(guestId, callsign));
			} catch (failure) {
				if (!(failure instanceof RoomClosed)) throw failure;
			}
		}
	}

	/** `POST /api/rooms/{id}/voice`: a member's token for the room's voice. */
	async voiceGrant(guestId: string, roomId: string): Promise<VoiceGrantResponse> {
		if (this.#voice === null) throw new HttpError(503, NO_VOICE_MESSAGE);
		const runner = isRoomId(roomId) ? this.#runners.get(roomId) : undefined;
		if (!runner || runner.closed || !runner.room.members.has(guestId)) {
			throw new HttpError(403, NOT_MEMBER_MESSAGE);
		}
		// Every change asked before this one has reached the voice side's list.
		await runner.idle();
		return this.#voice.token(roomId, guestId);
	}

	/**
	 * The guest id of whoever goes by `ref` and shares a running room with
	 * `guestId` (in `roomId` alone, when given), or null. People name each other
	 * by reference; only someone a guest is in a room with can be found so.
	 */
	companion(guestId: string, ref: string, roomId: string | null = null): string | null {
		const ids = roomId === null ? (this.#memberOf.get(guestId) ?? []) : [roomId];
		for (const id of ids) {
			const room = this.#runners.get(id)?.room;
			if (!room?.members.has(guestId)) continue;
			for (const other of room.members.keys()) {
				if (other !== guestId && sameText(publicRef(other), ref)) return other;
			}
		}
		return null;
	}

	/**
	 * A block or a speaking suspension among these guests changed (P2.5a): the
	 * voice service hears again the people of every room they are in, with the
	 * blocks and suspensions that hold now. In each room's queue, so the lists
	 * keep their order.
	 */
	async refreshVoice(guestIds: string[]): Promise<void> {
		if (this.#voice === null) return;
		const ids = new Set(guestIds.flatMap((guestId) => [...(this.#memberOf.get(guestId) ?? [])]));
		for (const id of ids) {
			try {
				await this.#runners.get(id)?.change((room) => {
					void this.#voice?.update(room.id, room.people());
				});
			} catch (failure) {
				if (!(failure instanceof RoomClosed)) throw failure;
			}
		}
	}

	/** Remove Persistent Channels unused past their time (the daily tidy). */
	tidy(): Promise<number> {
		return this.#store.expire(this.#clock());
	}

	/** Stop every timer and the voice side's retries: the server is stopping. */
	stop(): void {
		for (const timer of this.#timers.values()) clearTimeout(timer);
		this.#timers.clear();
		for (const id of [...this.#floorTimers.keys()]) this.#stopFloor(id);
		this.#voice?.stop();
	}

	/** Resolves once every room's changes so far, and the voice lists they made, are done (for tests). */
	async settled(): Promise<void> {
		await Promise.all([...this.#runners.values()].map((runner) => runner.idle()));
		await this.#voice?.settled();
	}

	#track(socket: Attached, guestId: string, roomId: string): void {
		let rooms = this.#socketsIn.get(socket);
		if (!rooms) this.#socketsIn.set(socket, (rooms = new Set()));
		rooms.add(roomId);
		let memberOf = this.#memberOf.get(guestId);
		if (!memberOf) this.#memberOf.set(guestId, (memberOf = new Set()));
		memberOf.add(roomId);
	}

	#untrack(socket: Attached, roomId: string): void {
		const rooms = this.#socketsIn.get(socket);
		rooms?.delete(roomId);
		if (rooms && !rooms.size) this.#socketsIn.delete(socket);
	}

	#forgetMembership(guestId: string, roomId: string): void {
		const memberOf = this.#memberOf.get(guestId);
		memberOf?.delete(roomId);
		if (memberOf && !memberOf.size) this.#memberOf.delete(guestId);
	}

	/** Close a room after `ms` unless someone is in it by then. */
	#schedule(runner: RoomRunner, ms: number): void {
		this.#cancel(runner.id);
		const timer = setTimeout(() => {
			this.#timers.delete(runner.id);
			this.#closeIfEmpty(runner).catch((failure: unknown) =>
				this.#log.error(`Closing an empty room failed (${(failure as Error).name})`)
			);
		}, ms);
		timer.unref?.();
		this.#timers.set(runner.id, timer);
	}

	#cancel(roomId: string): void {
		const timer = this.#timers.get(roomId);
		if (timer === undefined) return;
		clearTimeout(timer);
		this.#timers.delete(roomId);
	}

	/**
	 * Close a room if it is empty once every change before has settled. An
	 * ephemeral room is gone with its invites; a persistent one leaves memory
	 * and stays stored.
	 */
	async #closeIfEmpty(runner: RoomRunner): Promise<void> {
		if (!(await runner.closeIf((room) => room.empty))) return;
		this.#cancel(runner.id);
		this.#stopFloor(runner.id);
		if (this.#runners.get(runner.id) === runner) this.#runners.delete(runner.id);
		if (!runner.room.settings.persistent) this.#invites.forgetRoom(runner.id);
		// Not awaited, as in #tell: the voice service hears it when it can.
		void this.#voice?.closed(runner.id);
	}
}

/** The policy a request asks for, or a 400 naming what may be chosen. */
function invitePolicy(asked: p.CreateInviteRequest): InvitePolicy {
	if (
		asked.expires_in !== null &&
		!(INVITE_LIFETIMES as readonly number[]).includes(asked.expires_in)
	) {
		throw new HttpError(
			400,
			`Invalid request: expires_in: must be one of ${INVITE_LIFETIMES.join(', ')} seconds, or null`
		);
	}
	if (asked.max_uses !== null && (asked.max_uses < 1 || asked.max_uses > MAX_INVITE_USES)) {
		throw new HttpError(400, `Invalid request: max_uses: must be 1 to ${MAX_INVITE_USES}, or null`);
	}
	return { expiresIn: asked.expires_in, maxUses: asked.max_uses };
}
