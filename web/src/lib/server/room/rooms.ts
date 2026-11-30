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
 */
import type * as p from '../../protocol-v1.ts';
import { RequestError, HttpError } from '../api/errors.ts';
import type { GuestRecord, GuestStore } from '../api/guests.ts';
import {
	INVITE_CODE,
	inviteHash,
	invitePath,
	MemoryInvites,
	newInviteCode,
	usable,
	type InviteRecord
} from '../api/invites.ts';
import { RoomRequest } from '../api/protocol.ts';
import type { Attached } from '../api/site.ts';
import type { Connection, RoomHandler } from '../api/socket.ts';
import { describe, Invalid, parse } from '../api/validate.ts';
import type { Voice, VoiceGrantResponse } from '../api/voice.ts';
import type { RoomMode } from '../db/schema.ts';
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
	log?: RoomsLog;
}

const notFound = () => new RequestError('not_found', NOT_FOUND_MESSAGE);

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
	readonly #log: RoomsLog;
	readonly #runners = new Map<string, RoomRunner>();
	readonly #invites = new MemoryInvites();
	/** Guest id -> the rooms they are a member of. */
	readonly #memberOf = new Map<string, Set<string>>();
	/** Socket -> the rooms it is in. */
	readonly #socketsIn = new Map<Attached, Set<string>>();
	readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

	constructor(options: RoomsOptions) {
		this.#store = options.store;
		this.#guests = options.guests;
		this.#voice = options.voice ?? null;
		this.#clock = options.clock;
		this.#emptyGraceMs = options.emptyGraceMs ?? EMPTY_GRACE_MS;
		this.#unjoinedMs = options.unjoinedMs ?? UNJOINED_MS;
		this.#maxRooms = options.maxRooms ?? MAX_ROOMS;
		this.#roomsPerGuest = options.roomsPerGuest ?? ROOMS_PER_GUEST;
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

	/** `POST /api/rooms`: a room in `mode`, ephemeral or persistent, with a permanent invite. */
	create(guest: GuestRecord, mode: RoomMode, persistent: boolean): Promise<p.CreateRoomResponse> {
		return this.#make(guest, { mode, persistent, direct: false });
	}

	/** `POST /api/rooms/quick`: Drop a Line, a call of two that rings until the other joins. */
	quick(guest: GuestRecord): Promise<p.CreateRoomResponse> {
		return this.#make(guest, { mode: 'call', persistent: false, direct: true });
	}

	async #make(
		guest: GuestRecord,
		kind: { mode: RoomMode; persistent: boolean; direct: boolean }
	): Promise<p.CreateRoomResponse> {
		if (this.#runners.size >= this.#maxRooms) {
			throw new HttpError(503, BUSY_MESSAGE, { 'retry-after': '60' });
		}
		const settings: RoomSettings = {
			id: newRoomId(),
			name: roomName(),
			...kind,
			expiresAt: kind.persistent ? Math.ceil(this.#clock()) + CHANNEL_SECONDS : null
		};
		const inviteKind: p.InviteKind = kind.direct ? 'one_time' : 'permanent';
		let code: string;
		if (kind.persistent) {
			code = newInviteCode();
			await this.#store.create(settings, {
				roomId: settings.id,
				codeHash: inviteHash(code),
				kind: inviteKind,
				uses: 0
			});
		} else {
			code = this.#invites.issue(settings.id, inviteKind).code;
		}
		const runner = this.#open(settings);
		runner.room.admitted.add(guest.guestId);
		this.#schedule(runner, this.#unjoinedMs);
		return {
			room: runner.room.view(),
			invite: { code, path: invitePath(code), kind: inviteKind }
		};
	}

	#open(settings: RoomSettings): RoomRunner {
		const runner = new RoomRunner(settings);
		runner.listen((changed, changes) => this.#tell(changed, changes));
		this.#runners.set(settings.id, runner);
		return runner;
	}

	/** After a change: every socket in the room hears its state, the voice service its people. */
	#tell(runner: RoomRunner, changes: RoomChanges): void {
		const room = runner.room;
		if (changes.state) {
			const message: p.RoomMessage = { type: 'room', room: room.view() };
			for (const socket of room.sockets()) socket.send(message);
		}
		// Not awaited: lists for a room leave in the order they are made, and
		// a voice service that is away holds up no room.
		if (changes.people) void this.#voice?.update(room.id, room.people());
	}

	// The socket's messages after the hello.

	async handle(connection: Connection, message: Record<string, unknown>): Promise<void> {
		let request: p.JoinMessage | p.LeaveMessage;
		try {
			request = parse(RoomRequest, message);
		} catch (failure) {
			if (!(failure instanceof Invalid)) throw failure;
			throw new RequestError('bad_request', `Invalid message: ${describe(failure.issues[0])}`);
		}
		if (request.type === 'join') await this.#join(connection, request);
		else await this.#leave(connection, request.room);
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
			if (!INVITE_CODE.test(code)) throw notFound();
			const kept = this.#invites.find(code);
			if (kept) {
				const found = this.#runners.get(kept.roomId);
				if (!found) throw notFound();
				runner = found;
				way = { by: 'memory', invite: kept };
			} else {
				const stored = await this.#store.findByInvite(inviteHash(code), this.#clock());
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
					if (!usable(way.invite)) throw notFound();
					this.#invites.use(way.invite);
				} else if (!admitted && way.by === 'store') {
					if (!(await this.#store.use(way.invite))) throw notFound();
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
				if (!added) connection.send({ type: 'room', room: room.view() });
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
		if (!runner || !this.#memberOf.get(guestId)?.has(roomId)) {
			throw new RequestError('not_found', 'You are not in that room.');
		}
		try {
			await runner.change((room) => {
				for (const socket of room.leave(guestId)) {
					this.#untrack(socket, room.id);
					socket.send({ type: 'left', room: room.id, reason: 'left' });
				}
				this.#forgetMembership(guestId, room.id);
			});
		} catch (failure) {
			if (failure instanceof RoomClosed)
				throw new RequestError('not_found', 'You are not in that room.');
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

	/** Remove Persistent Channels unused past their time (the daily tidy). */
	tidy(): Promise<number> {
		return this.#store.expire(this.#clock());
	}

	/** Stop every timer and the voice side's retries: the server is stopping. */
	stop(): void {
		for (const timer of this.#timers.values()) clearTimeout(timer);
		this.#timers.clear();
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
		if (this.#runners.get(runner.id) === runner) this.#runners.delete(runner.id);
		if (!runner.room.settings.persistent) this.#invites.forgetRoom(runner.id);
		// Not awaited, as in #tell: the voice service hears it when it can.
		void this.#voice?.closed(runner.id);
	}
}
