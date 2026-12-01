// Mute, block and voice reports through the API (P2.5a): what each guest may
// do to whom, and what the voice service is told, which stops the audio of a
// block both ways and refuses a suspended guest's audio (Q-19).
import { describe, expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { publicRef } from '../api/auth.ts';
import { DEFAULT_LIMITS } from '../api/limits.ts';
import { NOT_TOGETHER_MESSAGE, NO_RELATION_MESSAGE } from '../api/api.ts';
import { VOICE_SUSPENSION_SECONDS } from '../api/safety.ts';
import { Client, guestOf, HOST, makeRoom, ORIGIN, send, setup } from './rooms.testing.ts';

type Setup = ReturnType<typeof setup>;

async function person(s: Setup) {
	const { guest, cookie } = await guestOf(s.site);
	const client = await new Client(s.sockets, cookie).open();
	return { guest, cookie, client, ref: publicRef(guest.guestId) };
}

/** A room its maker made, with others who came in through its link. */
async function roomOf(
	s: Setup,
	maker: Awaited<ReturnType<typeof person>>,
	...others: (typeof maker)[]
) {
	const made = await makeRoom(s.api, maker.cookie, { mode: 'call', persistent: false });
	await maker.client.join({ room: made.room.id });
	for (const other of others) await other.client.join({ invite: made.invite.code });
	return made.room.id;
}

/** The latest list the voice service heard for a room. */
async function listOf(s: Setup, room: string) {
	await s.rooms.settled();
	return s.lists.filter((list) => list.room === room).at(-1);
}

/** A report sent from a network of its own. */
function reportFrom(s: Setup, cookie: string, body: p.CreateReportRequest, peer: string) {
	return s.api(
		new Request(`${ORIGIN}/api/reports`, {
			method: 'POST',
			headers: { host: HOST, origin: ORIGIN, cookie: `hk_session=${cookie}` },
			body: JSON.stringify(body)
		}),
		{ peer }
	);
}

describe('mute and block', () => {
	it('blocks someone in the room: the voice service hears the pair, nobody leaves, and unblocking undoes it', async () => {
		const s = setup();
		const a = await person(s);
		const b = await person(s);
		const c = await person(s);
		const room = await roomOf(s, a, b, c);
		expect((await listOf(s, room))?.blocks).toEqual([]);
		const blocked = await send(s.api, 'PUT', `/api/relations/${b.ref}`, a.cookie, {
			kind: 'block'
		});
		expect(blocked.status).toBe(204);
		expect((await listOf(s, room))?.blocks).toEqual([[a.ref, b.ref]]);
		expect((await listOf(s, room))?.members).toHaveLength(3);
		expect(a.client.state(room)?.members).toHaveLength(3);
		const kept = await send(s.api, 'GET', '/api/relations', a.cookie);
		expect(await kept.json()).toEqual({ relations: [{ ref: b.ref, kind: 'block' }] });
		// The blocked person sees nothing of it.
		expect(await (await send(s.api, 'GET', '/api/relations', b.cookie)).json()).toEqual({
			relations: []
		});
		const undone = await send(s.api, 'DELETE', `/api/relations/${b.ref}`, a.cookie);
		expect(undone.status).toBe(204);
		expect((await listOf(s, room))?.blocks).toEqual([]);
		const again = await send(s.api, 'DELETE', `/api/relations/${b.ref}`, a.cookie);
		expect(again.status).toBe(404);
		expect(await again.json()).toEqual({ detail: NO_RELATION_MESSAGE });
	});

	it('keeps a mute for the muter alone: the voice service hears no block', async () => {
		const s = setup();
		const a = await person(s);
		const b = await person(s);
		const room = await roomOf(s, a, b);
		expect(
			(await send(s.api, 'PUT', `/api/relations/${b.ref}`, a.cookie, { kind: 'mute' })).status
		).toBe(204);
		expect((await listOf(s, room))?.blocks).toEqual([]);
		expect(await (await send(s.api, 'GET', '/api/relations', a.cookie)).json()).toEqual({
			relations: [{ ref: b.ref, kind: 'mute' }]
		});
		// A block replaces the mute; it holds in a second room the two share.
		const second = await roomOf(s, b, a);
		await send(s.api, 'PUT', `/api/relations/${b.ref}`, a.cookie, { kind: 'block' });
		expect((await listOf(s, room))?.blocks).toEqual([[a.ref, b.ref]]);
		expect((await listOf(s, second))?.blocks).toEqual([[b.ref, a.ref]]);
	});

	it('finds only people in a room with the guest, never the guest themself', async () => {
		const s = setup();
		const a = await person(s);
		const b = await person(s);
		const stranger = await person(s);
		await roomOf(s, a, b);
		for (const ref of [stranger.ref, a.ref, '0123456789abcdef']) {
			const response = await send(s.api, 'PUT', `/api/relations/${ref}`, a.cookie, {
				kind: 'block'
			});
			expect(response.status).toBe(404);
			expect(await response.json()).toEqual({ detail: NOT_TOGETHER_MESSAGE });
		}
		const bad = await send(s.api, 'PUT', `/api/relations/${b.ref}`, a.cookie, { kind: 'ban' });
		expect(bad.status).toBe(400);
		expect(
			(await send(s.api, 'PUT', `/api/relations/not-a-ref`, a.cookie, { kind: 'mute' })).status
		).toBe(404);
		expect((await send(s.api, 'GET', '/api/relations', null)).status).toBe(401);
	});

	it('forgets a burned guest’s mutes and blocks', async () => {
		const s = setup();
		const a = await person(s);
		const b = await person(s);
		const room = await roomOf(s, a, b);
		await send(s.api, 'PUT', `/api/relations/${b.ref}`, a.cookie, { kind: 'block' });
		expect(await s.site.safety.blocksInvolving(b.guest.guestId)).toEqual(
			new Set([a.guest.guestId])
		);
		await s.site.burn(a.guest.guestId);
		expect(await s.site.safety.blocksInvolving(b.guest.guestId)).toEqual(new Set());
		expect((await listOf(s, room))?.members.map((m) => m.publicRef)).toEqual([b.ref]);
	});
});

describe('voice reports (Q-19)', () => {
	it('suspend speaking after three people in three rooms from three networks: the voice service refuses it for a day', async () => {
		const s = setup();
		const target = await person(s);
		const reporters = [await person(s), await person(s), await person(s)];
		const rooms: string[] = [];
		for (const reporter of reporters) rooms.push(await roomOf(s, reporter, target));
		for (const [at, reporter] of reporters.entries()) {
			const response = await reportFrom(
				s,
				reporter.cookie,
				{ room: rooms[at], ref: target.ref },
				`198.51.100.${at + 1}`
			);
			expect(response.status).toBe(204);
			const silenced = (await listOf(s, rooms[at]))?.silenced;
			expect(silenced).toEqual(
				at < 2 ? [] : [[target.ref, (s.time.now + VOICE_SUSPENSION_SECONDS) * 1000]]
			);
		}
		// Every room the target is in hears it; they stay in each, listening.
		for (const room of rooms) {
			expect((await listOf(s, room))?.silenced).toHaveLength(1);
			expect(target.client.state(room)?.members).toHaveLength(2);
		}
	});

	it('are not reached from one network, and count a reporter once per person and room', async () => {
		const s = setup();
		const target = await person(s);
		const reporters = [await person(s), await person(s), await person(s)];
		const rooms: string[] = [];
		for (const reporter of reporters) rooms.push(await roomOf(s, reporter, target));
		for (const [at, reporter] of reporters.entries()) {
			for (let twice = 0; twice < 2; twice += 1) {
				const response = await reportFrom(
					s,
					reporter.cookie,
					{ room: rooms[at], ref: target.ref },
					'198.51.100.1'
				);
				expect(response.status).toBe(204);
			}
		}
		expect(await s.site.safety.speakingSuspendedUntil(target.guest.guestId, s.time.now)).toBeNull();
		expect(await s.site.safety.reportsAgainst(target.guest.guestId, 0)).toHaveLength(3);
		for (const room of rooms) expect((await listOf(s, room))?.silenced).toEqual([]);
	});

	it('name someone in the room with the reporter, and are limited per guest', async () => {
		const s = setup({ limits: { ...DEFAULT_LIMITS } });
		const a = await person(s);
		const b = await person(s);
		const c = await person(s);
		const room = await roomOf(s, a, b);
		const elsewhere = await roomOf(s, c);
		for (const body of [
			{ room: elsewhere, ref: c.ref },
			{ room, ref: c.ref },
			{ room, ref: a.ref },
			{ room: 'r_AAAAAAAAAAAAAAAA', ref: b.ref }
		]) {
			const response = await send(s.api, 'POST', '/api/reports', a.cookie, body);
			expect(response.status).toBe(404);
		}
		// Those count against the limit too: five at once, then one a minute.
		const response = await send(s.api, 'POST', '/api/reports', a.cookie, { room, ref: b.ref });
		expect(response.status).toBe(204);
		const limited = await send(s.api, 'POST', '/api/reports', a.cookie, { room, ref: b.ref });
		expect(limited.status).toBe(429);
		expect((await send(s.api, 'POST', '/api/reports', a.cookie, { room })).status).toBe(400);
	});
});
