// The control plane under concurrency (P2.4, from the retired P2.6): many
// guests at once joining, knocking, claiming the floor, raising hands,
// kicking, switching modes, locking, handing the host on, reloading and
// leaving, in an order a seeded random picks. Every room's state must stay
// whole after each step (a host who is a member, hands and the floor held by
// members, nobody both waiting and in), nothing may deadlock, the voice service
// must end up hearing each room's true members, and once everyone has gone no
// room may be left in memory.
import { describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { publicRef } from '../api/auth.ts';
import type { Room } from './room.ts';
import { Client, guestOf, makeRoom, setup } from './rooms.testing.ts';

/** A small seeded random (mulberry32), so a failing run can be run again. */
function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const MODES: p.RoomMode[] = ['walkie_talkie', 'call', 'meeting'];
const CODES = new Set<p.ErrorCode>([
	'bad_request',
	'not_found',
	'not_allowed',
	'room_full',
	'room_locked',
	'rate_limited'
]);

/** Everything a room promises about itself, whatever happened. */
function whole(room: Room): void {
	const members = new Set(room.members.keys());
	if (members.size) expect(members.has(room.host?.guestId ?? '')).toBe(true);
	else expect(room.host).toBeNull();
	for (const hand of room.hands) expect(members.has(hand)).toBe(true);
	expect(new Set(room.hands).size).toBe(room.hands.length);
	const holder = room.floor.holder;
	if (holder) {
		expect(room.walkie).toBe(true);
		expect(room.members.get(holder.guestId)?.sockets.has(holder.socket)).toBe(true);
	}
	for (const waiting of room.waiting.keys()) expect(members.has(waiting)).toBe(false);
	for (const banned of room.banned) expect(members.has(banned)).toBe(false);
	const numbers = [...room.members.values()].map((one) => one.member);
	expect(new Set(numbers).size).toBe(numbers.length);
}

/** Rejects if `work` has not settled within `ms`: a deadlock. */
function bounded<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout>;
	const stuck = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`${what} did not settle in ${ms} ms`)), ms);
	});
	return Promise.race([work, stuck]).finally(() => clearTimeout(timer));
}

/** Four seeds each run; `HOLLERKEY_RACE_SEEDS=200` runs seeds 1 to 200 instead, for a longer hunt. */
const SEEDS = process.env.HOLLERKEY_RACE_SEEDS
	? Array.from({ length: Number(process.env.HOLLERKEY_RACE_SEEDS) }, (_, at) => at + 1)
	: [1, 7, 42, 2026];

describe.each(SEEDS)('the room server under concurrency, seed %i', (seed) => {
	it('keeps every room whole, never deadlocks, and leaks no room', async () => {
		const pick = random(seed);
		const choose = <T>(items: readonly T[]): T => items[Math.floor(pick() * items.length)];
		const logged: string[] = [];
		const s = setup({
			rooms: { emptyGraceMs: 5, unjoinedMs: 50, log: { error: (line) => logged.push(line) } }
		});

		const people = await Promise.all(
			Array.from({ length: 12 }, async () => {
				const { guest, cookie } = await guestOf(s.site);
				return {
					guest,
					cookie,
					ref: publicRef(guest.guestId),
					client: await new Client(s.sockets, cookie).open()
				};
			})
		);
		const made = await Promise.all(
			[0, 1, 2].map((at) =>
				makeRoom(s.api, people[at].cookie, {
					mode: MODES[at],
					persistent: at === 2,
					lobby: at === 1
				})
			)
		);
		const sockets: Client[] = people.map((one) => one.client);

		/** One random thing someone does. */
		async function act(): Promise<void> {
			const at = Math.floor(pick() * people.length);
			const person = people[at];
			const client = sockets[at];
			const target = choose(made);
			const room = target.room.id;
			const running = s.rooms.room(room);
			const someone = running ? choose([...running.members.values(), null]) : null;
			const waiter = running ? choose([...running.waiting.values(), null]) : null;
			const number = someone?.member ?? Math.floor(pick() * 20);
			const roll = pick();
			if (roll < 0.2) await client.join({ invite: target.invite.code });
			else if (roll < 0.28) await client.join({ room });
			else if (roll < 0.36) await client.leave(room);
			else if (roll < 0.44) await client.say({ type: 'floor.claim', room });
			else if (roll < 0.5) await client.say({ type: 'floor.release', room });
			else if (roll < 0.55) await client.say({ type: choose(['hand.raise', 'hand.lower']), room });
			else if (roll < 0.6) await client.say({ type: 'member.kick', room, member: number });
			else if (roll < 0.66) await client.say({ type: 'room.mode', room, mode: choose(MODES) });
			else if (roll < 0.7) await client.say({ type: 'room.lock', room, locked: pick() < 0.4 });
			else if (roll < 0.74) await client.say({ type: 'room.lobby', room, lobby: pick() < 0.5 });
			else if (roll < 0.8) {
				await client.say({
					type: choose(['lobby.admit', 'lobby.decline']),
					room,
					ref: waiter ? publicRef(waiter.guestId) : person.ref
				});
			} else if (roll < 0.84) await client.say({ type: 'host.transfer', room, member: number });
			else if (roll < 0.87) await client.say({ type: 'floor.break_in', room });
			else if (roll < 0.9) await client.say({ type: 'mute.all', room });
			else {
				// A reload: the socket drops (a host departure, if it was the host's) and a new one opens.
				await client.drop();
				sockets[at] = await new Client(s.sockets, person.cookie).open();
			}
		}

		for (let round = 0; round < 40; round += 1) {
			// Ten people act at once; their socket messages interleave in the room queues.
			await bounded(Promise.all(Array.from({ length: 10 }, () => act())), 5000, `round ${round}`);
			await bounded(s.rooms.settled(), 5000, `settling round ${round}`);
			for (const { room } of made) {
				const running = s.rooms.room(room.id);
				if (running) whole(running);
			}
		}

		// Every refusal was one a client understands; no socket closed on a failure.
		for (const client of sockets) {
			for (const error of client.errors()) expect(CODES.has(error.code), error.message).toBe(true);
			expect(client.closedWith).not.toBe(1011);
		}
		expect(logged).toEqual([]);

		// The voice service heard each running room's true members last.
		await bounded(s.rooms.settled(), 5000, 'the voice lists');
		for (const { room } of made) {
			const running = s.rooms.room(room.id);
			if (!running) continue;
			const last = s.lists.filter((list) => list.room === room.id).at(-1);
			expect(last?.members.map((one) => one.member).sort()).toEqual(
				[...running.members.values()].map((one) => one.member).sort()
			);
		}

		// Everyone goes: every room closes, and none is left in memory.
		await bounded(Promise.all(sockets.map((client) => client.drop())), 5000, 'everyone dropping');
		const until = Date.now() + 5000;
		while (s.rooms.size > 0 && Date.now() < until) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		expect(s.rooms.size).toBe(0);
		s.rooms.stop();
	});
});
