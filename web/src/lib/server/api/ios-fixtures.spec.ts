// The iPhone and iPad app's protocol fixtures (P4.1), from one scripted session
// on the real room server (rooms.testing.ts: the site, its API and sockets in
// memory):
//
//   - protocol.json: every HTTP body and socket message of the session, each
//     with the protocol v1 type it is, for HollerKeyKit's tests to decode and
//     encode back to the same JSON (ProtocolFixtureTests.swift);
//   - session.json: the same session's sockets as each guest's saw them, in
//     order, what the app's room connection (P4.2) must make of them.
//
// Ids, codes, callsigns, tokens and room names are random; each is written as
// a stable stand-in (`room-1`, `callsign-2`), so the fixtures change only when
// what the server says changes. These tests fail while a committed fixture is
// stale. `pnpm ios:fixtures` writes them again.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type * as p from '../../protocol-v1.ts';
import { Client, ORIGIN, HOST, setup } from '../room/rooms.testing.ts';

const FIXTURES = new URL('../../../../../ios/HollerKeyKit/Fixtures/', import.meta.url);

type Json = unknown;
interface Exchange {
	method: string;
	path: string;
	request: { type: string; json: Json } | null;
	status: number;
	response: { type: string; json: Json } | null;
}
interface Said {
	from: 'client' | 'server';
	type: string;
	json: Json;
}

/** The protocol v1 type of each kind of message, by its `type`. */
const SERVER_TYPES: Record<p.ServerMessage['type'], string> = {
	welcome: 'WelcomeMessage',
	guest: 'GuestMessage',
	error: 'ErrorMessage',
	room: 'RoomMessage',
	left: 'LeftMessage',
	'floor.state': 'FloorStateMessage',
	'floor.granted': 'FloorGrantedMessage',
	'floor.busy': 'FloorBusyMessage',
	'floor.revoked': 'FloorRevokedMessage',
	waiting: 'WaitingMessage',
	muted: 'MutedMessage',
	'unmute.asked': 'UnmuteAskedMessage'
};
const CLIENT_TYPES: Record<p.ClientMessage['type'], string> = {
	hello: 'HelloMessage',
	join: 'JoinMessage',
	leave: 'LeaveMessage',
	'floor.claim': 'FloorClaimMessage',
	'floor.release': 'FloorReleaseMessage',
	'floor.break_in': 'FloorBreakInMessage',
	'floor.policy': 'FloorPolicyMessage',
	'hand.raise': 'HandRaiseMessage',
	'hand.lower': 'HandLowerMessage',
	'hand.dismiss': 'HandDismissMessage',
	'host.transfer': 'HostTransferMessage',
	'room.lock': 'RoomLockMessage',
	'room.lobby': 'RoomLobbyMessage',
	'lobby.admit': 'LobbyAdmitMessage',
	'lobby.decline': 'LobbyDeclineMessage',
	'mute.all': 'MuteAllMessage',
	'unmute.ask': 'UnmuteAskMessage',
	'room.mode': 'RoomModeMessage',
	'member.kick': 'MemberKickMessage'
};

/** Fields whose strings are random, and the stand-in each is written as. */
const RANDOM = new Set([
	'id',
	'room',
	'code',
	'ref',
	'callsign',
	'token',
	'invite',
	'name',
	'spoken'
]);

async function record() {
	const s = setup({ rooms: { floorSecondMs: 2 } });
	const http: Exchange[] = [];
	const sockets: Record<string, Said[]> = {};

	async function call(
		method: string,
		path: string,
		cookie: string | null,
		body: { type: string; json: Json } | null,
		responseType: string | null
	): Promise<{ status: number; json: Json; cookie: string | null }> {
		const headers = new Headers({ host: HOST, origin: ORIGIN, 'hollerkey-client': 'ios/1' });
		if (cookie) headers.set('cookie', `hk_session=${cookie}`);
		const response = await s.api(
			new Request(`${ORIGIN}${path}`, {
				method,
				headers,
				body: body ? JSON.stringify(body.json) : null
			}),
			{ peer: '203.0.113.7' }
		);
		const text = await response.text();
		const json = text ? (JSON.parse(text) as Json) : null;
		const type = response.status >= 400 ? 'HttpError' : responseType;
		http.push({
			method,
			path,
			request: body,
			status: response.status,
			response: json === null || type === null ? null : { type, json }
		});
		const set = response.headers.get('set-cookie')?.match(/hk_session=([^;]*)/)?.[1] ?? null;
		return { status: response.status, json, cookie: set };
	}

	/** A socket of one guest, every message either way kept in order under `name`. */
	function socket(name: string, cookie: string) {
		const said: Said[] = (sockets[name] = []);
		const client = new Client(s.sockets, cookie);
		const heard = () => {
			while (seen < client.received.length) {
				const message = client.received[seen++];
				said.push({ from: 'server', type: SERVER_TYPES[message.type], json: message });
			}
		};
		let seen = 0;
		return {
			client,
			heard,
			async say(message: p.ClientMessage) {
				heard();
				said.push({ from: 'client', type: CLIENT_TYPES[message.type], json: message });
				await client.say(message);
				heard();
			}
		};
	}

	// The app's first requests: the server's configuration, and a guest.
	await call('GET', '/api/config', null, null, 'ConfigResponse');
	const alpha = (await call('POST', '/api/session', null, null, 'SessionResponse')).cookie!;
	const bravo = (await call('POST', '/api/session', null, null, 'SessionResponse')).cookie!;
	await call('POST', '/api/session', alpha, null, 'SessionResponse');
	await call(
		'PATCH',
		'/api/guest',
		alpha,
		{ type: 'RenameGuestRequest', json: { callsign: 'Kilo Ten' } },
		'GuestResponse'
	);

	// Rooms of each mode, a Persistent Channel, a Drop a Line call, and a refusal.
	const made = (await call(
		'POST',
		'/api/rooms',
		alpha,
		{
			type: 'CreateRoomRequest',
			json: { mode: 'walkie_talkie', persistent: false, floor: { control: 'single', seconds: 15 } }
		},
		'CreateRoomResponse'
	)) as { json: p.CreateRoomResponse };
	await call(
		'POST',
		'/api/rooms',
		alpha,
		{ type: 'CreateRoomRequest', json: { mode: 'call', persistent: true, floor: null } },
		'CreateRoomResponse'
	);
	await call(
		'POST',
		'/api/rooms',
		bravo,
		{ type: 'CreateRoomRequest', json: { mode: 'meeting', persistent: false, floor: null } },
		'CreateRoomResponse'
	);
	await call('POST', '/api/rooms/quick', bravo, null, 'CreateRoomResponse');
	await call(
		'POST',
		'/api/rooms',
		alpha,
		{ type: 'CreateRoomRequest', json: { mode: 'radio', persistent: false, floor: null } },
		null
	);

	// A Walkie-Talkie channel: its maker and a guest who joins through the invite.
	const room = made.json.room.id;
	const a = socket('alpha', alpha);
	const b = socket('bravo', bravo);
	await a.say({ type: 'hello', protocol: 1 });
	await a.say({ type: 'join', room, invite: null });
	await b.say({ type: 'hello', protocol: 1 });
	await b.say({ type: 'join', room: null, invite: made.json.invite.code });
	a.heard();
	await call('POST', `/api/rooms/${room}/voice`, bravo, null, 'VoiceGrantResponse');

	// Safety (P2.5a): a mute, the list of them, undone; a report.
	const bravoRef = (b.client.state(room) as p.RoomState).members[1].ref;
	await call(
		'PUT',
		`/api/relations/${bravoRef}`,
		alpha,
		{ type: 'SetRelationRequest', json: { kind: 'mute' } },
		null
	);
	await call('GET', '/api/relations', alpha, null, 'RelationsResponse');
	await call('DELETE', `/api/relations/${bravoRef}`, alpha, null, null);
	await call(
		'POST',
		'/api/reports',
		alpha,
		{ type: 'CreateReportRequest', json: { room, ref: bravoRef } },
		null
	);

	// The floor: a claim granted, one refused as busy, a release, the host breaking
	// in, the policy changed, and a turn the transmission timer ends.
	await a.say({ type: 'floor.claim', room });
	await b.say({ type: 'floor.claim', room });
	await a.say({ type: 'floor.release', room });
	await b.say({ type: 'floor.claim', room });
	await a.say({ type: 'floor.break_in', room });
	a.heard();
	b.heard();
	await a.say({ type: 'floor.release', room });
	await a.say({ type: 'floor.policy', room, control: 'single', seconds: 15 });
	await b.say({ type: 'floor.claim', room });
	// The transmission timer (15 s, in 2 ms seconds here) ends the turn: wait for it, by the clock.
	const ended = Date.now() + 5000;
	while (
		!b.client.received.some(
			(message) => message.type === 'floor.revoked' && message.reason === 'timeout'
		)
	) {
		if (Date.now() > ended) throw new Error('the transmission timer never ended the turn');
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	a.heard();
	b.heard();
	await a.say({ type: 'floor.policy', room, control: 'open', seconds: 60 });
	b.heard();

	// A rename reaches the guest's sockets and the room; a refused join; leaving.
	await call(
		'PATCH',
		'/api/guest',
		bravo,
		{ type: 'RenameGuestRequest', json: { callsign: null } },
		'GuestResponse'
	);
	a.heard();
	b.heard();
	await b.say({ type: 'join', room: null, invite: 'no-such-invite00' });
	await b.say({ type: 'leave', room });
	a.heard();

	// Invites (P2.2): a counted, expiring link with a spoken code; a rotation; a revocation.
	const extra = (await call(
		'POST',
		`/api/rooms/${room}/invites`,
		alpha,
		{ type: 'CreateInviteRequest', json: { expires_in: 3600, max_uses: 5, spoken: true } },
		'InviteLink'
	)) as { json: p.InviteLink };
	await call(
		'POST',
		`/api/rooms/${room}/invites`,
		alpha,
		{ type: 'CreateInviteRequest', json: { expires_in: null, max_uses: 1, spoken: false } },
		'InviteLink'
	);
	await call(`DELETE`, `/api/rooms/${room}/invites/${extra.json.id}`, alpha, null, null);
	await call(
		'POST',
		`/api/rooms/${room}/invites/rotate`,
		alpha,
		{ type: 'RotateInvitesRequest', json: { spoken: true } },
		'InviteLink'
	);
	await call(
		'POST',
		`/api/rooms/${room}/invites`,
		alpha,
		{ type: 'CreateInviteRequest', json: { expires_in: 60, max_uses: null, spoken: false } },
		null
	);
	// Moderation (P2.4), in a meeting with a waiting lobby: a knock admitted, hands
	// raised, dismissed and lowered, mute all and an unmute asked, a lock that
	// refuses a newcomer, a knock declined, a mode switch, the host handed on and
	// back, the lobby off, and a kick that keeps its guest out.
	const charlie = (await call('POST', '/api/session', null, null, 'SessionResponse')).cookie!;
	const delta = (await call('POST', '/api/session', null, null, 'SessionResponse')).cookie!;
	const echo = (await call('POST', '/api/session', null, null, 'SessionResponse')).cookie!;
	const meeting = (await call(
		'POST',
		'/api/rooms',
		charlie,
		{
			type: 'CreateRoomRequest',
			json: { mode: 'meeting', persistent: false, floor: null, lobby: true }
		},
		'CreateRoomResponse'
	)) as { json: p.CreateRoomResponse };
	const hall = meeting.json.room.id;
	const code = meeting.json.invite.code;
	const c = socket('charlie', charlie);
	const d = socket('delta', delta);
	const e = socket('echo', echo);
	await c.say({ type: 'hello', protocol: 1 });
	await c.say({ type: 'join', room: hall, invite: null });
	await d.say({ type: 'hello', protocol: 1 });
	await d.say({ type: 'join', room: null, invite: code });
	c.heard();
	const deltaRef = (c.client.state(hall) as p.RoomState).waiting[0].ref;
	await c.say({ type: 'lobby.admit', room: hall, ref: deltaRef });
	d.heard();
	const deltaNumber = (d.client.state(hall) as p.RoomState).members[1].member;
	await d.say({ type: 'hand.raise', room: hall });
	await c.say({ type: 'hand.dismiss', room: hall, member: deltaNumber });
	await d.say({ type: 'hand.raise', room: hall });
	await d.say({ type: 'hand.lower', room: hall });
	await c.say({ type: 'mute.all', room: hall });
	await c.say({ type: 'unmute.ask', room: hall, member: deltaNumber });
	d.heard();
	await c.say({ type: 'room.lock', room: hall, locked: true });
	await e.say({ type: 'hello', protocol: 1 });
	await e.say({ type: 'join', room: null, invite: code });
	await c.say({ type: 'room.lock', room: hall, locked: false });
	await e.say({ type: 'join', room: null, invite: code });
	c.heard();
	const echoRef = (c.client.state(hall) as p.RoomState).waiting[0].ref;
	await c.say({ type: 'lobby.decline', room: hall, ref: echoRef });
	e.heard();
	await c.say({ type: 'room.mode', room: hall, mode: 'walkie_talkie' });
	await c.say({ type: 'host.transfer', room: hall, member: deltaNumber });
	d.heard();
	const charlieNumber = (d.client.state(hall) as p.RoomState).members[0].member;
	await d.say({ type: 'host.transfer', room: hall, member: charlieNumber });
	c.heard();
	await c.say({ type: 'room.lobby', room: hall, lobby: false });
	d.heard();
	await c.say({ type: 'member.kick', room: hall, member: deltaNumber });
	d.heard();
	await d.say({ type: 'join', room: null, invite: code });
	c.heard();

	s.rooms.stop();
	return { http, sockets };
}

/** Each random string as a stable stand-in, by the field it first came in and its order. */
function stabilize<T>(value: T): T {
	const seen = new Map<string, string>();
	const counts = new Map<string, number>();
	const visit = (node: unknown, key: string | null): unknown => {
		if (Array.isArray(node)) return node.map((item) => visit(item, key));
		if (node && typeof node === 'object') {
			return Object.fromEntries(
				Object.entries(node).map(([k, v]) => [k, k === 'json' ? visit(v, null) : visit(v, k)])
			);
		}
		if (typeof node === 'string' && key && RANDOM.has(key) && !node.startsWith('no-such')) {
			if (!seen.has(node)) {
				const n = (counts.get(key) ?? 0) + 1;
				counts.set(key, n);
				seen.set(node, `${key}-${n}`);
			}
			return seen.get(node);
		}
		return node;
	};
	// The stand-ins also replace each value inside other strings: a path, an invite's link.
	const replaced = visit(value, null);
	let text = JSON.stringify(replaced);
	for (const [from, to] of [...seen].sort((x, y) => y[0].length - x[0].length)) {
		text = text.split(from).join(to);
	}
	return JSON.parse(text) as T;
}

const recorded = stabilize(await record());

function check(name: string, value: unknown) {
	const text = JSON.stringify(value, null, '\t') + '\n';
	const file = new URL(name, FIXTURES);
	if (process.env.IOS_FIXTURES === 'write') writeFileSync(file, text);
	expect(readFileSync(file, 'utf8') === text, `${name} is stale: run pnpm ios:fixtures`).toBe(true);
}

it('protocol.json holds every body and message of the session, each with its type', () => {
	const types = new Set([
		...recorded.http.flatMap((one) => [one.request?.type, one.response?.type]),
		...Object.values(recorded.sockets).flatMap((said) => said.map((one) => one.type))
	]);
	// Every message either way, and every body the server answers with, is in it.
	for (const type of [...Object.values(SERVER_TYPES), ...Object.values(CLIENT_TYPES)]) {
		expect(types, type).toContain(type);
	}
	for (const type of [
		'ConfigResponse',
		'SessionResponse',
		'GuestResponse',
		'CreateRoomResponse',
		'VoiceGrantResponse',
		'HttpError',
		'RenameGuestRequest',
		'CreateRoomRequest'
	]) {
		expect(types, type).toContain(type);
	}
	check('protocol.json', {
		note: 'Written by pnpm ios:fixtures (web/src/lib/server/api/ios-fixtures.spec.ts). Never edit by hand.',
		http: recorded.http,
		messages: Object.values(recorded.sockets).flat()
	});
});

it('session.json is the session as each guest’s socket saw it', () => {
	check('session.json', {
		note: 'Written by pnpm ios:fixtures (web/src/lib/server/api/ios-fixtures.spec.ts). Never edit by hand.',
		sockets: recorded.sockets
	});
});
