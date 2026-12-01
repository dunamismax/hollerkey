// The control-plane load check (P6.4, after RiverMind Poker's P7.3): guests in Walkie-Talkie
// channels and moderated meetings on a running room server, timing every action from the
// moment its message is sent to the moment the room's answer shows it.
//
//   node scripts/load-test.ts --url http://127.0.0.1:4490 [--unit NAME] [--out results.json]
//
// It needs nothing beyond Node 26: fetch, and the WebSocket built into Node, which can send a
// cookie. Each guest makes its own session (POST /api/session) from an address of its own,
// sent as X-Forwarded-For, which the server believes only from loopback, as behind Caddy. So
// it is run on the host beside the server it loads (deploy/load-test.sh, a staging copy),
// never against the live site: from outside every guest would share one address and meet
// the per-network limits. No voice: the control plane alone (the voice service was sized by
// P1.6 and `pnpm voice:load`).
//
// --channels Walkie-Talkie channels (default 14) of --channel-people (5) and --meetings
// meetings (6) of --meeting-people (16): 166 guests in 20 rooms. Each room's maker makes it
// and joins by its id, the rest by its invite. Then for --minutes (3): in a channel each
// person, every --think-min to --think-max seconds, presses the key (floor.claim, answered
// floor.granted or floor.busy), holds a granted floor 0.5 to 2 s and lets go (floor.release,
// answered by the floor's state); in a meeting each person raises a hand and lowers it. Every
// --churn seconds (20) one person in each room leaves and joins again by the invite, and each
// meeting's host removes someone (member.kick), who comes back as a new guest.
//
// With --unit, the server's systemd unit's memory is read every five seconds (run as root).
// It prints each kind of action's round trips (p50, p95, p99, max), the refusals and errors
// and the memory, and writes them as JSON to --out.
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { parseArgs, promisify } from 'node:util';
import type * as p from '../src/lib/protocol-v1.ts';

const run = promisify(execFile);

const { values: options } = parseArgs({
	options: {
		url: { type: 'string' },
		channels: { type: 'string', default: '14' },
		'channel-people': { type: 'string', default: '5' },
		meetings: { type: 'string', default: '6' },
		'meeting-people': { type: 'string', default: '16' },
		minutes: { type: 'string', default: '3' },
		'think-min': { type: 'string', default: '1' },
		'think-max': { type: 'string', default: '4' },
		churn: { type: 'string', default: '20' },
		unit: { type: 'string' },
		out: { type: 'string' }
	}
});
if (!options.url) throw new Error('--url is required, such as http://127.0.0.1:4490');
const BASE = options.url.replace(/\/$/, '');
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';
const CHANNELS = Number(options.channels);
const CHANNEL_PEOPLE = Number(options['channel-people']);
const MEETINGS = Number(options.meetings);
const MEETING_PEOPLE = Number(options['meeting-people']);
const MINUTES = Number(options.minutes);
const THINK = [Number(options['think-min']), Number(options['think-max'])];
const CHURN = Number(options.churn);
const WAIT_MS = 10_000;

const now = (): number => performance.now();
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const between = (low: number, high: number): number => low + Math.random() * (high - low);
const started = now();
const seconds = (): number => (now() - started) / 1000;
let running = true;

// --- What is measured. ----------------------------------------------------------------------

type Action = 'join' | 'claim' | 'release' | 'hand' | 'leave' | 'kick';
const trips = new Map<Action, number[]>();
const refusals: string[] = [];
const errors = new Map<string, number>();
const memory: { at: number; current: number; peak: number | null }[] = [];
const load: number[] = [];
let granted = 0;
let busy = 0;

function trip(action: Action, ms: number): void {
	trips.set(action, [...(trips.get(action) ?? []), ms]);
}

function countError(code: string): void {
	errors.set(code, (errors.get(code) ?? 0) + 1);
}

function percentile(sorted: number[], q: number): number | null {
	if (!sorted.length) return null;
	return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}

function summary(values: number[]) {
	const sorted = [...values].sort((a, b) => a - b);
	const round = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
	return {
		count: sorted.length,
		p50: round(percentile(sorted, 0.5)),
		p95: round(percentile(sorted, 0.95)),
		p99: round(percentile(sorted, 0.99)),
		max: round(sorted.at(-1) ?? null)
	};
}

// --- A guest: a session from an address of its own, and one socket. -------------------------

let addresses = 0;

type Waiter = { test: (message: p.ServerMessage) => boolean; done: (ok: boolean) => void };

class Guest {
	readonly address: string;
	cookie = '';
	ref = '';
	socket: WebSocket | null = null;
	closed = false;
	/** In the middle of an action: churn leaves them be, so no answer is cut off. */
	busy = false;
	/** Which run of person() is this guest's: a guest who left and came back gets a new one. */
	turn = 0;
	/** This script closed the socket, so its closing is no error. */
	private closing = false;
	room: p.RoomState | null = null;
	private waiters: Waiter[] = [];

	constructor() {
		addresses += 1;
		const n = addresses;
		this.address = `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
	}

	static async create(): Promise<Guest> {
		const guest = new Guest();
		const response = await guest.request('POST', '/api/session');
		if (response.status !== 200)
			throw new Error(`session ${response.status}: ${await response.text()}`);
		const cookie = /hk_session=([^;]+)/.exec(response.headers.get('set-cookie') ?? '');
		if (!cookie) throw new Error('no session cookie was set');
		guest.cookie = `hk_session=${cookie[1]}`;
		guest.ref = ((await response.json()) as p.SessionResponse).ref;
		await guest.connect();
		return guest;
	}

	request(method: string, path: string, body?: unknown): Promise<Response> {
		const headers: Record<string, string> = { 'x-forwarded-for': this.address };
		if (this.cookie) headers.cookie = this.cookie;
		if (body !== undefined) headers['content-type'] = 'application/json';
		return fetch(BASE + path, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	}

	/** An open socket that has been welcomed. */
	connect(): Promise<void> {
		const socket = new WebSocket(WS_URL, {
			headers: { cookie: this.cookie, 'x-forwarded-for': this.address }
		} as unknown as string[]);
		this.socket = socket;
		this.closed = false;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('no welcome in 30 s')), 30_000);
			socket.onopen = () => this.send({ type: 'hello', protocol: 1 });
			socket.onerror = () => countError('socket_error');
			socket.onclose = () => {
				this.closed = true;
				clearTimeout(timer);
				reject(new Error('the socket closed before the welcome'));
			};
			socket.onmessage = (event) => {
				const message = JSON.parse(String(event.data)) as p.ServerMessage;
				if (message.type !== 'welcome') return;
				clearTimeout(timer);
				socket.onclose = () => {
					this.closed = true;
					if (running && !this.closing) countError('socket_closed');
				};
				socket.onmessage = (next) => this.receive(JSON.parse(String(next.data)) as p.ServerMessage);
				resolve();
			};
		});
	}

	send(message: p.ClientMessage | { type: 'hello'; protocol: number }): void {
		if (!this.closed) this.socket?.send(JSON.stringify(message));
	}

	receive(message: p.ServerMessage): void {
		if (message.type === 'error') countError(message.code);
		if (message.type === 'room') this.room = message.room;
		if (message.type === 'left') this.room = null;
		this.waiters = this.waiters.filter((waiter) => {
			if (!waiter.test(message)) return true;
			waiter.done(true);
			return false;
		});
	}

	/** Sends `message` and times it until a message passes `test`; false after 10 s. */
	async act(action: Action, message: p.ClientMessage, test: Waiter['test']): Promise<boolean> {
		const sent = now();
		const answered = new Promise<boolean>((resolve) => {
			const waiter: Waiter = { test, done: resolve };
			this.waiters.push(waiter);
			setTimeout(() => {
				this.waiters = this.waiters.filter((w) => w !== waiter);
				resolve(false);
			}, WAIT_MS);
		});
		this.send(message);
		const ok = await answered;
		if (ok) trip(action, now() - sent);
		else refusals.push(`${action}: no answer in ${WAIT_MS / 1000} s`);
		return ok;
	}

	/** This guest's member number in the room it is in. */
	get member(): number | null {
		return this.room?.members.find((m) => m.ref === this.ref)?.member ?? null;
	}

	join(room: string | null, invite: string | null): Promise<boolean> {
		return this.act('join', { type: 'join', room, invite }, (m) => {
			if (m.type === 'error') return true;
			return m.type === 'room' && m.room.members.some((member) => member.ref === this.ref);
		});
	}

	close(): void {
		this.closing = true;
		this.closed = true;
		this.socket?.close();
	}
}

// --- A room and its people. -----------------------------------------------------------------

interface Room {
	id: string;
	invite: string;
	mode: p.RoomMode;
	host: Guest;
	people: Guest[];
}

const rooms: Room[] = [];

async function makeRoom(mode: p.RoomMode, size: number): Promise<void> {
	const host = await Guest.create();
	const made = await host.request('POST', '/api/rooms', { mode, persistent: false });
	if (made.status !== 201) {
		refusals.push(`room ${made.status}: ${await made.text()}`);
		return;
	}
	const answer = (await made.json()) as p.CreateRoomResponse;
	const room: Room = { id: answer.room.id, invite: answer.invite.code, mode, host, people: [host] };
	if (!(await host.join(room.id, null))) return;
	rooms.push(room);
	await Promise.all(
		Array.from({ length: size - 1 }, async () => {
			const guest = await Guest.create();
			if (await guest.join(null, room.invite)) room.people.push(guest);
		})
	);
}

/** One person's turn in a channel: press the key, hold a granted floor, let go. */
async function talk(room: Room, guest: Guest): Promise<void> {
	let answer: 'granted' | 'busy' | null = null;
	await guest.act('claim', { type: 'floor.claim', room: room.id }, (m) => {
		if (m.type === 'floor.granted' || m.type === 'floor.busy') {
			answer = m.type === 'floor.granted' ? 'granted' : 'busy';
			return true;
		}
		return m.type === 'error';
	});
	if (answer === 'busy') busy += 1;
	if (answer !== 'granted') return;
	granted += 1;
	await sleep(between(500, 2000));
	const me = guest.member;
	await guest.act(
		'release',
		{ type: 'floor.release', room: room.id },
		(m) => (m.type === 'floor.state' && m.floor.holder !== me) || m.type === 'error'
	);
}

/** One person's turn in a meeting: a hand raised, then lowered. */
async function hand(room: Room, guest: Guest): Promise<void> {
	const me = guest.member;
	if (me === null) return;
	const raised = await guest.act(
		'hand',
		{ type: 'hand.raise', room: room.id },
		(m) => (m.type === 'room' && m.room.hands.includes(me)) || m.type === 'error'
	);
	if (!raised) return;
	await sleep(between(500, 3000));
	await guest.act(
		'hand',
		{ type: 'hand.lower', room: room.id },
		(m) => (m.type === 'room' && !m.room.hands.includes(me)) || m.type === 'error'
	);
}

async function person(room: Room, guest: Guest): Promise<void> {
	guest.turn += 1;
	const turn = guest.turn;
	await sleep(between(0, THINK[1] * 1000));
	while (running && guest.turn === turn && room.people.includes(guest) && !guest.closed) {
		guest.busy = true;
		if (room.mode === 'walkie_talkie') await talk(room, guest);
		else await hand(room, guest);
		guest.busy = false;
		await sleep(between(THINK[0], THINK[1]) * 1000);
	}
}

/** Someone leaves and joins again by the invite; in a meeting the host removes someone too. */
async function churn(room: Room): Promise<void> {
	while (running) {
		await sleep(between(0.5, 1.5) * CHURN * 1000);
		if (!running) break;
		const others = room.people.filter((g) => g !== room.host && !g.busy);
		const leaving = others[Math.floor(Math.random() * others.length)];
		if (leaving) {
			room.people = room.people.filter((g) => g !== leaving);
			await leaving.act(
				'leave',
				{ type: 'leave', room: room.id },
				(m) => (m.type === 'left' && m.room === room.id) || m.type === 'error'
			);
			await sleep(between(500, 2000));
			if (await leaving.join(null, room.invite)) {
				room.people.push(leaving);
				void person(room, leaving);
			}
		}
		if (room.mode !== 'meeting') continue;
		const removable = room.people.filter((g) => g !== room.host && !g.busy && g.member !== null);
		const removed = removable[Math.floor(Math.random() * removable.length)];
		if (!removed) continue;
		const member = removed.member!;
		room.people = room.people.filter((g) => g !== removed);
		await room.host.act(
			'kick',
			{ type: 'member.kick', room: room.id, member },
			(m) =>
				(m.type === 'room' && !m.room.members.some((x) => x.member === member)) ||
				m.type === 'error'
		);
		removed.close();
		// They come back as someone new, as a person would on another device.
		await sleep(between(500, 2000));
		const again = await Guest.create();
		if (await again.join(null, room.invite)) {
			room.people.push(again);
			void person(room, again);
		}
	}
}

// --- Memory and load. -------------------------------------------------------------------------

async function sample(): Promise<void> {
	load.push(loadavg()[0]);
	if (!options.unit) return;
	try {
		const { stdout } = await run('systemctl', [
			'show',
			'-p',
			'MemoryCurrent',
			'-p',
			'MemoryPeak',
			options.unit
		]);
		const value = (key: string) => {
			const found = new RegExp(`^${key}=(\\d+)$`, 'm').exec(stdout);
			return found ? Number(found[1]) : null;
		};
		const current = value('MemoryCurrent');
		if (current !== null) memory.push({ at: seconds(), current, peak: value('MemoryPeak') });
	} catch {
		// systemctl is missing or the unit is gone: no memory sample.
	}
}

// --- The run. ---------------------------------------------------------------------------------

const sampler = setInterval(() => void sample(), 5_000);
await sample();
console.log(
	`making ${CHANNELS} channels of ${CHANNEL_PEOPLE} and ${MEETINGS} meetings of ${MEETING_PEOPLE} at ${BASE}`
);
await Promise.all([
	...Array.from({ length: CHANNELS }, () => makeRoom('walkie_talkie', CHANNEL_PEOPLE)),
	...Array.from({ length: MEETINGS }, () => makeRoom('meeting', MEETING_PEOPLE))
]);
const people = rooms.reduce((total, room) => total + room.people.length, 0);
console.log(`${people} people in ${rooms.length} rooms in ${seconds().toFixed(1)} s`);

const activity = rooms.flatMap((room) => [
	...room.people.map((guest) => person(room, guest)),
	churn(room)
]);
const progress = setInterval(() => {
	const all = [...trips.values()].flat();
	console.log(
		`${seconds().toFixed(0)} s: ${all.length} actions, p95 ${summary(all).p95} ms, ` +
			`${refusals.length} refused, errors ${JSON.stringify(Object.fromEntries(errors))}`
	);
}, 30_000);
await sleep(MINUTES * 60_000);
running = false;
clearInterval(progress);
await Promise.race([Promise.all(activity), sleep(WAIT_MS + 3_000)]);
clearInterval(sampler);
await sample();
for (const room of rooms) for (const guest of room.people) guest.close();

const all = [...trips.values()].flat();
const result = {
	url: BASE,
	seconds: Math.round(seconds()),
	rooms: {
		channels: rooms.filter((r) => r.mode === 'walkie_talkie').length,
		meetings: rooms.filter((r) => r.mode === 'meeting').length,
		people,
		guests: addresses
	},
	trips: {
		all: summary(all),
		...Object.fromEntries([...trips].map(([action, values]) => [action, summary(values)]))
	},
	floor: { granted, busy },
	refusals,
	errors: Object.fromEntries(errors),
	memory: memory.length
		? {
				unit: options.unit,
				maxCurrentMB: Math.round(Math.max(...memory.map((m) => m.current)) / 2 ** 20),
				peakMB: memory.at(-1)!.peak === null ? null : Math.round(memory.at(-1)!.peak! / 2 ** 20),
				samples: memory.map((m) => [Math.round(m.at), Math.round(m.current / 2 ** 20)])
			}
		: null,
	loadAverage: { max: Math.max(...load) }
};
console.log(
	JSON.stringify(
		{ ...result, memory: result.memory && { ...result.memory, samples: undefined } },
		null,
		2
	)
);
if (options.out) writeFileSync(options.out, JSON.stringify(result, null, 2) + '\n');
process.exit(0);
