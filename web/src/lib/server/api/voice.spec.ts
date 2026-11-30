// The room server's side of voice (P1.4): tokens for a room's members, and
// member lists that reach the voice service, again and again until they do.
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { publicRef } from './auth.ts';
import { HttpError } from './errors.ts';
import { Voice, httpVoiceLink, type Log, type VoiceLink } from './voice.ts';
import { readMembers, type MemberList } from '../voice/members.ts';
import { readToken, voiceKey } from '../voice/tokens.ts';

const secret = new TextEncoder().encode('the room server voice tests secret');
const key = voiceKey(secret);
const ROOM = 'Rm1x-2_yZ0aQ';
const guest = (n: number) => `g_guest-${String(n).padStart(9, '0')}x`;
const lines: string[] = [];
const log: Log = { info: (line) => lines.push(line), warn: (line) => lines.push(line) };
const clock = 1_800_000_000;

// A link that records every list and takes it only while it is up.
function recording(up = true) {
	const tries: { at: number; list: MemberList; arrived: boolean }[] = [];
	const link: VoiceLink & { up: boolean } = {
		up,
		async send(list) {
			const arrived = link.up;
			tries.push({ at: performance.now(), list, arrived });
			if (!arrived) throw new Error('the voice service refused a member list: 503');
		}
	};
	return { link, tries };
}

const voice = (link: VoiceLink, more: Partial<ConstructorParameters<typeof Voice>[0]> = {}) =>
	new Voice({ secret, link, now: () => clock, log, retry: { firstMs: 5, mostMs: 20 }, ...more });

describe('voice tokens', () => {
	it('go to a member of the room, naming the room, their member number and public reference', async () => {
		const { link } = recording();
		const rooms = voice(link);
		await rooms.update(ROOM, [
			{ member: 0, guestId: guest(1) },
			{ member: 3, guestId: guest(2) }
		]);
		const grant = await rooms.token(ROOM, guest(2));
		expect(grant).toMatchObject({ room: ROOM, member: 3, url: '/voice' });
		expect(readToken(key, grant.token, ROOM, clock)).toMatchObject({
			room: ROOM,
			member: 3,
			publicRef: publicRef(guest(2))
		});
		// The guest id is nowhere in it.
		expect(grant.token).not.toContain(guest(2));
		await rooms.settled();
	});

	it('go to nobody else, nor to anyone of a room that closed', async () => {
		const { link } = recording();
		const rooms = voice(link);
		await rooms.update(ROOM, [{ member: 0, guestId: guest(1) }]);
		await expect(rooms.token(ROOM, guest(9))).rejects.toThrow(HttpError);
		await expect(rooms.token('another-room', guest(1))).rejects.toMatchObject({ status: 403 });
		await rooms.closed(ROOM);
		await expect(rooms.token(ROOM, guest(1))).rejects.toMatchObject({ status: 403 });
		await rooms.settled();
	});
});

describe('what the voice service hears', () => {
	it('each room’s members, the blocks among them and who is silenced, by public reference only', async () => {
		const { link, tries } = recording();
		const rooms = voice(link, {
			blocksOf: async (id) =>
				new Set(id === guest(2) ? [guest(1)] : id === guest(1) ? [guest(2)] : []),
			silencedUntil: async (_room, id) => (id === guest(3) ? clock + 60 : null)
		});
		await rooms.update(ROOM, [
			{ member: 0, guestId: guest(1) },
			{ member: 1, guestId: guest(2) },
			{ member: 2, guestId: guest(3) }
		]);
		await rooms.settled();
		expect(tries).toHaveLength(1);
		expect(tries[0].list).toEqual({
			room: ROOM,
			at: clock * 1000,
			members: [0, 1, 2].map((member) => ({ member, publicRef: publicRef(guest(member + 1)) })),
			blocks: [[publicRef(guest(1)), publicRef(guest(2))]],
			silenced: [[publicRef(guest(3)), (clock + 60) * 1000]]
		});
		expect(JSON.stringify(tries)).not.toContain('g_guest');
		// Lists are ordered, never twice at one instant.
		await rooms.update(ROOM, [{ member: 0, guestId: guest(1) }]);
		await rooms.closed(ROOM);
		await rooms.settled();
		expect(tries.map(({ list }) => list.at)).toEqual([
			clock * 1000,
			clock * 1000 + 1,
			clock * 1000 + 2
		]);
		expect(tries.at(-1)!.list.members).toEqual([]);
		// A room nobody was in sends nothing when it closes.
		await rooms.closed('never-opened');
		expect(tries).toHaveLength(3);
	});
});

describe('a member list that does not arrive', () => {
	it('is sent again until it arrives, waiting longer each time up to its longest wait', async () => {
		const { link, tries } = recording(false);
		const rooms = voice(link);
		await rooms.update(ROOM, [{ member: 0, guestId: guest(1) }]);
		await expect.poll(() => tries.length, { timeout: 2000 }).toBeGreaterThanOrEqual(5);
		link.up = true;
		await rooms.settled();
		expect(tries.at(-1)!.arrived).toBe(true);
		expect(tries.filter((one) => one.arrived)).toHaveLength(1);
		const waits = tries.slice(1).map((one, at) => one.at - tries[at].at);
		// 5, 10, 20, 20, … ms: doubled each time, then held at the longest.
		expect(waits[0]).toBeGreaterThanOrEqual(4);
		expect(waits[1]).toBeGreaterThanOrEqual(9);
		expect(waits[2]).toBeGreaterThanOrEqual(19);
		expect(Math.max(...waits)).toBeLessThan(200);
		expect(lines.some((line) => line.startsWith('A voice member list did not arrive'))).toBe(true);
		expect(lines.some((line) => /arrived after \d+ tries/.test(line))).toBe(true);
		// Nothing logged names the room or anyone in it.
		expect(lines.join('\n')).not.toContain(ROOM);
		expect(lines.join('\n')).not.toContain(publicRef(guest(1)));
	});

	it('gives way to a newer list, which is the one that arrives', async () => {
		const { link, tries } = recording(false);
		const rooms = voice(link, { retry: { firstMs: 1000, mostMs: 1000 } });
		await rooms.update(ROOM, [{ member: 0, guestId: guest(1) }]);
		// The first list waits a second to be tried again; the next replaces it at once.
		link.up = true;
		await rooms.update(ROOM, [
			{ member: 0, guestId: guest(1) },
			{ member: 1, guestId: guest(2) }
		]);
		await rooms.settled();
		expect(tries.map(({ list, arrived }) => [list.members.length, arrived])).toEqual([
			[1, false],
			[2, true]
		]);
	});

	it('never holds up a token, and is no longer tried once the server stops', async () => {
		const { link, tries } = recording(false);
		const rooms = voice(link, { retry: { firstMs: 60_000, mostMs: 60_000 } });
		await rooms.update(ROOM, [{ member: 0, guestId: guest(1) }]);
		const started = performance.now();
		const grant = await rooms.token(ROOM, guest(1));
		expect(grant.token).toBeTruthy();
		expect(performance.now() - started).toBeLessThan(500);
		rooms.stop();
		await rooms.settled();
		const count = tries.length;
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(tries).toHaveLength(count);
	});
});

describe('the link to the voice service', () => {
	let server: Server | null = null;
	afterEach(
		() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
	);

	async function listen(status: (list: MemberList | null) => number) {
		const got: (MemberList | null)[] = [];
		server = createServer((request, response) => {
			let body = '';
			request.on('data', (chunk) => (body += chunk));
			request.on('end', () => {
				const header = (name: string) => request.headers[name] as string | undefined;
				const list = readMembers(
					key,
					body,
					header('x-voice-time'),
					header('x-voice-signature'),
					Date.now()
				);
				got.push(list);
				response
					.writeHead(request.url !== '/members' ? 404 : list === null ? 401 : status(list))
					.end();
			});
		});
		await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
		const { port } = server!.address() as { port: number };
		return { base: `http://127.0.0.1:${port}`, got };
	}

	it('signs each list with the voice key, and counts it arrived only on a 204', async () => {
		let answer = 503;
		const { base, got } = await listen(() => answer);
		const link = httpVoiceLink(base, key);
		const list: MemberList = {
			room: ROOM,
			at: Date.now(),
			members: [{ member: 0, publicRef: publicRef(guest(1)) }],
			blocks: [],
			silenced: []
		};
		await expect(link.send(list)).rejects.toThrow('refused a member list: 503');
		answer = 204;
		await link.send(list);
		expect(got).toEqual([list, list]);
		// Signed with another key, the voice service would not read it.
		const forged = httpVoiceLink(base, voiceKey(new Uint8Array(8)));
		await expect(forged.send(list)).rejects.toThrow();
		expect(got.at(-1)).toBeNull();
	});

	it('says only that the voice service could not be reached, never where', async () => {
		const link = httpVoiceLink('http://127.0.0.1:9', key);
		const error = await link
			.send({ room: ROOM, at: 1, members: [], blocks: [], silenced: [] })
			.catch((one: Error) => one);
		expect((error as Error).message).toMatch(/^could not reach the voice service: \w+$/);
		expect((error as Error).message).not.toContain('127.0.0.1');
	});
});
