// The iPhone and iPad app's recorded sessions, replayed against this server (P4.3a,
// ported from RiverMind Poker's). An app build stays on phones for weeks, so a server
// change must keep serving every build from `OLDEST_APP_BUILD` on. Each build that
// changes what it sends records its own session (`app-sessions/build-<n>.json`,
// AppSessionRecordingTests.swift), and here:
//
// - every HTTP request it made is made again, as it made it (the ids it learned from
//   earlier answers put back in, no `Origin`, its `HollerKey-Client` header), and must
//   get the status it got then;
// - its room socket sends again every message the build sent, in order, with the ids
//   it learned put back in;
// - and every answer and server message must still hold what the build read: each field
//   that was always there is there, with a JSON type the build has seen it take. Fields
//   it never saw, and kinds of message it never saw, are free: the app ignores unknown
//   fields and decodes unknown kinds as themselves (docs/ios.md).
//
// The recordings are made against `ios/test.sh`'s local server, which runs without a
// voice service, so the replay's rooms have none either (a voice token is refused, 503).
//
// Raising `OLDEST_APP_BUILD` retires the recordings of the builds below it.
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { OLDEST_APP_BUILD } from './protocol.ts';
import { Client, HOST, setup, type Setup } from '../room/rooms.testing.ts';

const DIRECTORY = new URL('./app-sessions/', import.meta.url);

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface HttpStep {
	request: { method: string; path: string; body: Json };
	status: number;
	response: Json;
	/** Made while the socket was open, once it had sent this many messages (from build 2). */
	after?: number;
}
interface SocketStep {
	socket: string;
	sent: Record<string, Json>[];
	received: Record<string, Json>[];
}
interface Recording {
	build: number;
	steps: (HttpStep | SocketStep)[];
}

export function recordings(): Recording[] {
	return readdirSync(DIRECTORY)
		.filter((name) => /^build-\d+\.json$/.test(name))
		.map((name) => JSON.parse(readFileSync(new URL(name, DIRECTORY), 'utf8')) as Recording)
		.sort((a, b) => a.build - b.build);
}

// What a build read: a value's JSON types, an object's fields and whether each was
// always there, and an array's items, told apart by their `type` where they have one.

type JsonType = 'null' | 'boolean' | 'number' | 'string' | 'array' | 'object';

interface Shape {
	types: Set<JsonType>;
	fields: Map<string, { shape: Shape; always: boolean }>;
	/** Array items by their `type`, or under '' when they have none. */
	items: Map<string, Shape>;
}

function jsonType(value: Json): JsonType {
	if (value === null) return 'null';
	if (Array.isArray(value)) return 'array';
	return typeof value as JsonType;
}

function variant(value: Json): string {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return '';
	return typeof value.type === 'string' ? value.type : '';
}

function emptyShape(): Shape {
	return { types: new Set(), fields: new Map(), items: new Map() };
}

/** The shape of every value in `values`, merged. */
export function shapeOf(values: readonly Json[]): Shape {
	const shape = emptyShape();
	const objects: Record<string, Json>[] = [];
	const items: Json[] = [];
	for (const value of values) {
		shape.types.add(jsonType(value));
		if (Array.isArray(value)) items.push(...value);
		else if (value !== null && typeof value === 'object') objects.push(value);
	}
	const keys = new Set(objects.flatMap((o) => Object.keys(o)));
	for (const key of keys) {
		const present = objects.filter((o) => Object.hasOwn(o, key));
		shape.fields.set(key, {
			shape: shapeOf(present.map((o) => o[key])),
			always: present.length === objects.length
		});
	}
	const byVariant = new Map<string, Json[]>();
	for (const item of items) {
		const tag = variant(item);
		byVariant.set(tag, [...(byVariant.get(tag) ?? []), item]);
	}
	for (const [tag, list] of byVariant) shape.items.set(tag, shapeOf(list));
	return shape;
}

/** Where `value` no longer holds what `shape` says the build read, by path. */
export function mismatches(shape: Shape, value: Json, path = '$'): string[] {
	// A field the build only ever saw as null tells nothing of its other type.
	if (shape.types.size === 1 && shape.types.has('null')) return [];
	const type = jsonType(value);
	if (!shape.types.has(type)) return [`${path}: ${type}, where build saw ${[...shape.types]}`];
	const found: string[] = [];
	if (type === 'object') {
		const object = value as Record<string, Json>;
		for (const [key, field] of shape.fields) {
			if (!Object.hasOwn(object, key)) {
				if (field.always) found.push(`${path}.${key}: missing`);
				continue;
			}
			found.push(...mismatches(field.shape, object[key], `${path}.${key}`));
		}
	} else if (type === 'array') {
		(value as Json[]).forEach((item, i) => {
			const known = shape.items.get(variant(item));
			if (known) found.push(...mismatches(known, item, `${path}[${i}]`));
		});
	}
	return found;
}

/** Each placeholder the recording holds (`<room>`, `<invite>`) and what it is now. */
class Names {
	private readonly values = new Map<string, string>();

	/** Learn the placeholders in a recorded answer from the answer given now. */
	learn(recorded: Json, now: Json): void {
		if (typeof recorded === 'string' && /^<[\w-]+>$/.test(recorded) && typeof now === 'string') {
			if (!this.values.has(recorded)) this.values.set(recorded, now);
		} else if (Array.isArray(recorded) && Array.isArray(now)) {
			recorded.forEach((item, i) => this.learn(item, now[i] ?? null));
		} else if (recorded && now && typeof recorded === 'object' && typeof now === 'object') {
			for (const [key, item] of Object.entries(recorded)) {
				this.learn(item, (now as Record<string, Json>)[key] ?? null);
			}
		}
	}

	fill<T extends Json>(value: T): T {
		if (typeof value === 'string') return (this.values.get(value) ?? value) as T;
		if (Array.isArray(value)) return value.map((item) => this.fill(item)) as T;
		if (value !== null && typeof value === 'object') {
			return Object.fromEntries(
				Object.entries(value).map(([key, item]) => [key, this.fill(item)])
			) as T;
		}
		return value;
	}

	path(path: string): string {
		const [route, query] = path.split('?', 2);
		const filled = route
			.split('/')
			.map((part) => (this.values.has(part) ? encodeURIComponent(this.values.get(part)!) : part))
			.join('/');
		return query === undefined ? filled : `${filled}?${query}`;
	}
}

const servers: Setup[] = [];

afterEach(() => {
	while (servers.length) servers.pop()!.rooms.stop();
});

/** Replays a recording; returns every place an answer no longer holds what the build read. */
async function replay(recording: Recording): Promise<string[]> {
	const s = setup({ voice: false });
	servers.push(s);
	const names = new Names();
	const client = `ios/${recording.build}`;
	let session: string | null = null;
	const found: string[] = [];

	// The socket open now, and where it was opened, while requests made in its session
	// are replayed between its messages.
	let open: { socket: OpenSocket; index: number } | null = null;
	const finish = async () => {
		if (!open) return;
		found.push(...(await open.socket.finish()).map((m) => `#${open!.index} ${m}`));
		open = null;
	};

	for (const [index, step] of recording.steps.entries()) {
		if ('socket' in step) {
			await finish();
			if (!session) {
				found.push(`#${index} the build opened a socket with no session`);
				continue;
			}
			open = { socket: new OpenSocket(s, step, names, session), index };
			continue;
		}
		if (open && step.after !== undefined) await open.socket.sendUpTo(step.after);
		else await finish();
		// As the app sends it: no Origin, the build's header, the session cookie.
		const headers = new Headers({ host: HOST, 'hollerkey-client': client });
		if (session) headers.set('cookie', `hk_session=${session}`);
		if (step.request.body !== null) headers.set('content-type', 'application/json');
		const response = await s.api(
			new Request(`https://${HOST}${names.path(step.request.path)}`, {
				method: step.request.method,
				headers,
				body: step.request.body === null ? null : JSON.stringify(names.fill(step.request.body))
			}),
			{ peer: '203.0.113.7' }
		);
		const cookie = /hk_session=([^;]*)/.exec(response.headers.get('set-cookie') ?? '');
		if (cookie) session = cookie[1] || null;
		const what = `#${index} ${step.request.method} ${step.request.path}`;
		const text = await response.text();
		if (response.status !== step.status) {
			found.push(`${what}: ${response.status}, where build got ${step.status}: ${text}`);
			continue;
		}
		await s.rooms.settled();
		if (step.response === null) continue;
		const now = JSON.parse(text) as Json;
		found.push(...mismatches(shapeOf([step.response]), now).map((m) => `${what} ${m}`));
		names.learn(step.response, now);
	}
	await finish();
	return found;
}

/** What the build sent on its socket, sent in order, and what comes back checked. */
class OpenSocket {
	private readonly socket: Client;
	private sent = 0;

	constructor(
		private readonly s: Setup,
		private readonly step: SocketStep,
		private readonly names: Names,
		session: string
	) {
		this.socket = new Client(s.sockets, session);
	}

	/** Sends the build's messages until `count` have gone. */
	async sendUpTo(count: number): Promise<void> {
		while (this.sent < Math.min(count, this.step.sent.length)) {
			await this.socket.say(this.names.fill(this.step.sent[this.sent]));
			this.sent += 1;
			await this.s.rooms.settled();
		}
	}

	/** Sends the rest, closes the socket as the build did, and checks what came back. */
	async finish(): Promise<string[]> {
		await this.sendUpTo(this.step.sent.length);
		await this.socket.drop();
		await this.s.rooms.settled();
		return checkSocket(this.step, this.socket);
	}
}

/** Each kind of message that came is held to what the build saw of that kind. */
function checkSocket(step: SocketStep, socket: Client): string[] {
	const byType = new Map<string, Json[]>();
	for (const message of step.received) {
		const type = String(message.type);
		byType.set(type, [...(byType.get(type) ?? []), message]);
	}
	const found: string[] = [];
	const seen = new Set<string>();
	for (const message of socket.received as unknown as Json[]) {
		const type = variant(message);
		seen.add(type);
		const recorded = byType.get(type);
		if (recorded) found.push(...mismatches(shapeOf(recorded), message).map((m) => `${type} ${m}`));
	}
	for (const type of byType.keys()) {
		if (!seen.has(type)) found.push(`no ${type} message came, where the build got one`);
	}
	return found;
}

describe('the iPhone and iPad app builds this server still serves', () => {
	const all = recordings();

	it('include a recording of the oldest one', () => {
		expect(all.map((r) => r.build)).toContain(OLDEST_APP_BUILD);
	});

	for (const recording of all.filter((r) => r.build >= OLDEST_APP_BUILD)) {
		it(`build ${recording.build}: every request is served as it was, with what the build read`, async () => {
			expect(await replay(recording)).toEqual([]);
		}, 30_000);
	}

	it('catches a field the build read that has gone', () => {
		const shape = shapeOf([{ id: 'r', host: 0, floor: { holder: 3, left_ms: null } }]);
		expect(mismatches(shape, { id: 's', host: 1, floor: { holder: 4, left_ms: 9 } })).toEqual([]);
		expect(mismatches(shape, { id: 's', floor: { holder: '4' } })).toEqual([
			'$.host: missing',
			'$.floor.holder: string, where build saw number',
			'$.floor.left_ms: missing'
		]);
		const messages = shapeOf([
			[
				{ type: 'floor.granted', room: 'r', left_ms: 1 },
				{ type: 'left', room: 'r', reason: 'left' }
			]
		]);
		expect(
			mismatches(messages, [
				{ type: 'left', room: 'r' },
				{ type: 'new', x: 1 }
			])
		).toEqual(['$[0].reason: missing']);
	});
});
