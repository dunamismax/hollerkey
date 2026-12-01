// The voice service (P1.4) with real mediasoup workers, driven over voice
// signalling v1 by clients that hold real MLS members (group.ts): who it lets
// in, how it carries the group, how it carries audio, how its worker pool
// shares rooms and survives a crash, and what it logs.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { publicRef } from '../api/auth.ts';
import { Voice } from '../api/voice.ts';
import { Member, commitEpoch, type Identity } from '../../voice/group.ts';
import { pskFromLink, type RoomPsk } from '../../voice/psk.ts';
import {
	CLOSE,
	MAX_MESSAGE_BYTES,
	MAX_PEOPLE,
	LARGE_ROOM,
	LARGE_ROOM_SPEAKERS,
	speakerCap,
	MAX_SPEAKERS,
	VOICE_PROTOCOL,
	fromBase64,
	toBase64,
	type Answer,
	type Notice,
	type RequestType,
	type Requests,
	type ServerMessage
} from '../../voice/signalling.ts';
import { Media, AUDIO_LEVEL_URI } from './media.ts';
import type { MemberList } from './members.ts';
import { VoiceService, type Session } from './service.ts';
import { issueToken, voiceKey } from './tokens.ts';

const key = voiceKey(new TextEncoder().encode('the voice service tests'));
const ROOM = 'Rm1x-2_yZ0aQ';
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const guestId = (member: number) => `g_member-${String(member).padStart(6, '0')}-id`;
const who = (member: number): Identity => ({ publicRef: publicRef(guestId(member)), member });

let media: Media;
let lines: string[] = [];
let clock = 1_800_000_000;
const service = () =>
	new VoiceService({
		key,
		media,
		log: (line) => lines.push(line),
		now: () => clock
	});

beforeAll(async () => {
	media = await Media.start({
		listenIps: ['127.0.0.1'],
		port: 0,
		workers: 1,
		announced: null,
		log: (line) => lines.push(line)
	});
});
afterAll(() => media.close());

// Opus as a browser sends it, for a producer that needs no real connection.
const OPUS = (ssrc: number, extensions: { uri: string; id: number }[] = []) => ({
	codecs: [
		{
			mimeType: 'audio/opus',
			payloadType: 111,
			clockRate: 48000,
			channels: 2,
			parameters: { useinbandfec: 1, usedtx: 1 }
		}
	],
	headerExtensions: [{ uri: 'urn:ietf:params:rtp-hdrext:sdes:mid', id: 1 }, ...extensions],
	encodings: [{ ssrc }],
	rtcp: { cname: `c${ssrc}` },
	mid: '0'
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

// One client's socket to the service, and the group member it holds.
class Page {
	sent: ServerMessage[] = [];
	closed: { code: number; reason: string } | null = null;
	member: Member | null = null;
	welcome: Requests['hello']['response'] | null = null;
	identity: Identity;
	// The Room Secret's PSK this client holds (psk.ts), or none.
	psk: RoomPsk | null = null;
	#nextId = 1;
	#waiting = new Map<number, (answer: Answer) => void>();
	#notices: Notice[] = [];
	#noticeWaiters: (() => void)[] = [];
	session: Session;

	constructor(service: VoiceService, member: number, identity: Identity = who(member)) {
		this.identity = identity;
		this.session = service.open({
			send: (text) => {
				const message = JSON.parse(text) as ServerMessage;
				this.sent.push(message);
				if ('id' in message) {
					this.#waiting.get(message.id)?.(message);
					this.#waiting.delete(message.id);
				} else {
					this.#notices.push(message);
					for (const wake of this.#noticeWaiters.splice(0)) wake();
				}
			},
			close: (code, reason) => {
				this.closed ??= { code, reason };
				this.session.closed(code);
			}
		});
	}

	raw(text: string): void {
		this.session.receive(text);
	}

	ask<T extends RequestType>(type: T, data: Requests[T]['request']): Promise<Answer<T>> {
		const id = this.#nextId++;
		const answered = new Promise<Answer>((resolve) => this.#waiting.set(id, resolve));
		this.session.receive(JSON.stringify({ id, type, ...data }));
		return answered as Promise<Answer<T>>;
	}

	async ok<T extends RequestType>(
		type: T,
		data: Requests[T]['request']
	): Promise<Requests[T]['response']> {
		const answer = await this.ask(type, data);
		if (!answer.ok) throw new Error(`${type} refused: ${answer.error}`);
		return answer as unknown as Requests[T]['response'];
	}

	token(room = ROOM, member = this.identity.member): string {
		return issueToken(key, { room, member, publicRef: this.identity.publicRef }, clock);
	}

	async hello(token = this.token(), room = ROOM): Promise<Answer<'hello'>> {
		const answer = await this.ask('hello', { v: VOICE_PROTOCOL, room, token });
		if (answer.ok) this.welcome = answer as unknown as Requests['hello']['response'];
		return answer;
	}

	// The notices the client has not looked at yet, waiting for at least `count`.
	async notices(count = 1): Promise<Notice[]> {
		for (let tries = 0; this.#notices.length < count; tries += 1) {
			if (tries > 200) throw new Error(`waited for ${count} notices, have ${this.#notices.length}`);
			await new Promise<void>((resolve) => {
				this.#noticeWaiters.push(resolve);
				setTimeout(resolve, 20);
			});
		}
		return this.#notices.splice(0);
	}

	pending(): Notice[] {
		return this.#notices.splice(0);
	}

	// Make the group, or join it by external commit, starting again from the
	// GroupInfo a refusal carries.
	async joinGroup(): Promise<number> {
		const service = fromBase64(this.welcome!.service)!;
		let groupInfo = this.welcome!.groupInfo;
		for (let tries = 0; tries < 5; tries += 1) {
			if (groupInfo === null) {
				const made = await Member.create(
					this.identity,
					fromBase64(this.welcome!.group)!,
					service,
					this.psk
				);
				const answer = await this.ask('group.create', { groupInfo: toBase64(made.groupInfo) });
				if (answer.ok) {
					this.member = made.member;
					return (answer as unknown as { leaf: number }).leaf;
				}
				groupInfo = answer.groupInfo ?? null;
				continue;
			}
			const candidate = await Member.join(this.identity, fromBase64(groupInfo)!, service, this.psk);
			const answer = await this.ask('group.commit', {
				commit: toBase64(candidate.commit),
				groupInfo: toBase64(candidate.groupInfo)
			});
			if (answer.ok) {
				this.member = candidate.member;
				return (answer as unknown as { leaf: number }).leaf;
			}
			groupInfo = answer.groupInfo ?? null;
		}
		throw new Error('could not join the group');
	}

	// Apply every MLS notice so far, in order; the rest are returned.
	async apply(notices: Notice[]): Promise<Notice[]> {
		const rest: Notice[] = [];
		for (const notice of notices) {
			if (notice.notice === 'mls') await this.member!.receive(fromBase64(notice.message)!);
			else rest.push(notice);
		}
		return rest;
	}

	// Apply every MLS notice so far, as room.ts does: a commit made in this
	// member's epoch that it cannot apply is refused to the service.
	async applyRefusing(notices: Notice[]): Promise<Notice[]> {
		const rest: Notice[] = [];
		for (const notice of notices) {
			if (notice.notice !== 'mls') {
				rest.push(notice);
				continue;
			}
			const bytes = fromBase64(notice.message)!;
			const result = await this.member!.receive(bytes);
			if (result.kind === 'rejected' && commitEpoch(bytes) === this.member!.epoch) {
				await this.ok('group.refuse', { epoch: Number(this.member!.epoch + 1n) });
			}
		}
		return rest;
	}

	async commit(): Promise<Answer<'group.commit'>> {
		const candidate = await this.member!.commit();
		const answer = await this.ask('group.commit', {
			commit: toBase64(candidate.commit),
			groupInfo: toBase64(candidate.groupInfo)
		});
		if (answer.ok) this.member = candidate.member;
		return answer;
	}

	leave(code = 1001): void {
		this.session.closed(code);
	}
}

async function agree(pages: Page[]): Promise<string> {
	const key = hex(await pages[0].member!.baseKey());
	for (const page of pages) {
		expect(page.member!.epoch).toBe(pages[0].member!.epoch);
		expect(hex(await page.member!.baseKey())).toBe(key);
		expect(page.member!.pendingRemovals()).toEqual([]);
	}
	return key;
}

describe('who the voice service lets in', () => {
	it('welcomes a token for the room, with what a client needs to join the group', async () => {
		const voice = service();
		const page = new Page(voice, 2);
		const answer = await page.hello();
		expect(answer.ok).toBe(true);
		const welcome = page.welcome!;
		expect(welcome).toMatchObject({
			v: VOICE_PROTOCOL,
			member: 2,
			publicRef: who(2).publicRef,
			groupInfo: null,
			silenced: null
		});
		expect(fromBase64(welcome.service)).toHaveLength(32);
		expect(fromBase64(welcome.group)).toHaveLength(16);
		expect(welcome.peers).toEqual([]);
		const opus = welcome.routerRtpCapabilities.codecs!.filter((c) => c.mimeType === 'audio/opus');
		expect(opus).toHaveLength(1);
		expect(opus[0].parameters).toMatchObject({ useinbandfec: 1 });
		expect(welcome.routerRtpCapabilities.codecs!.every((c) => c.kind === 'audio')).toBe(true);
		const uris = welcome.routerRtpCapabilities.headerExtensions!.map(({ uri }) => uri);
		expect(uris).not.toContain(AUDIO_LEVEL_URI);
		expect(uris).toContain('urn:ietf:params:rtp-hdrext:sdes:mid');
		page.leave();
	});

	it('refuses forged, expired, reused and other-room tokens, and closes the socket', async () => {
		const voice = service();
		const genuine = new Page(voice, 0);
		const token = genuine.token();
		const forged = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
		const cases: [string, string, string][] = [
			['forged', forged, ROOM],
			['another room', genuine.token('another-room'), ROOM],
			['another room asked', token, 'another-room'],
			[
				'signed with another key',
				issueToken(voiceKey(new Uint8Array(8)), { room: ROOM, ...who(0) }, clock),
				ROOM
			]
		];
		for (const [label, value, room] of cases) {
			const page = new Page(voice, 0);
			const answer = await page.hello(value, room);
			expect(answer, label).toEqual({ id: 1, ok: false, error: 'bad-token' });
			expect(page.closed?.code, label).toBe(CLOSE.unauthorised);
		}
		// An expired one: issued, then used a minute later.
		const late = new Page(voice, 0);
		const old = late.token();
		clock += 60;
		expect((await late.hello(old)).ok).toBe(false);
		expect(late.closed?.code).toBe(CLOSE.unauthorised);
		// Reused: the first socket gets in, a second with the same token does not.
		const first = new Page(voice, 1);
		const once = first.token();
		expect((await first.hello(once)).ok).toBe(true);
		const second = new Page(voice, 1);
		expect(await second.hello(once)).toEqual({ id: 1, ok: false, error: 'bad-token' });
		expect(second.closed?.code).toBe(CLOSE.unauthorised);
		expect(first.closed).toBeNull();
		first.leave();
		expect(lines).toContain('refused a token: forged');
		expect(lines).toContain('refused a token: other-room');
		expect(lines).toContain('refused a token: expired');
		expect(lines).toContain('refused a token: reused');
	});

	it('speaks one version, and nothing before hello', async () => {
		const voice = service();
		for (const v of [0, VOICE_PROTOCOL + 1]) {
			const old = new Page(voice, 0);
			expect(await old.ask('hello', { v, room: ROOM, token: old.token() })).toEqual({
				id: 1,
				ok: false,
				error: 'unsupported-version'
			});
			expect(old.closed?.code).toBe(CLOSE.protocol);
		}
		const early = new Page(voice, 0);
		early.raw(JSON.stringify({ id: 1, type: 'transport.create', direction: 'send' }));
		expect(early.closed?.code).toBe(CLOSE.protocol);
		for (const text of [
			'not json',
			'[]',
			'{"id":1,"type":"teleport"}',
			'{"id":-1,"type":"hello"}'
		]) {
			const page = new Page(voice, 0);
			page.raw(text);
			expect(page.closed?.code, text).toBe(CLOSE.protocol);
		}
	});

	it('limits the size and rate of what a socket sends', async () => {
		const voice = service();
		const big = new Page(voice, 0);
		await big.hello();
		big.raw(
			JSON.stringify({ id: 9, type: 'consumer.resume', consumer: 'x'.repeat(MAX_MESSAGE_BYTES) })
		);
		expect(big.closed?.code).toBe(CLOSE.protocol);
		const flood = new Page(voice, 1);
		await flood.hello();
		for (let n = 0; n < 100 && !flood.closed; n += 1) {
			void flood.ask('consumer.resume', { consumer: 'nobody' });
		}
		expect(flood.closed?.code).toBe(CLOSE.rate);
		expect(lines).toContain('closed a socket that sent too much');
		// The rate refills: a socket that waits may go on.
		const patient = new Page(voice, 2);
		await patient.hello();
		for (let n = 0; n < 200; n += 1) {
			if (n % 50 === 49) clock += 3;
			expect((await patient.ask('consumer.resume', { consumer: 'nobody' })).ok).toBe(false);
		}
		expect(patient.closed).toBeNull();
		patient.leave();
	});

	it('holds one socket a member, and no more people than a room holds (Q-5)', async () => {
		const voice = service();
		const first = new Page(voice, 0);
		await first.hello();
		const other = new Page(voice, 1);
		await other.hello();
		// The same member again, from a reloaded client.
		clock += 27.6;
		const again = new Page(voice, 0);
		await again.hello();
		expect(first.closed?.code).toBe(CLOSE.replaced);
		// The line says how long they were in and how their socket closed, nobody
		// named (P6.2): the replaced socket by the service's code, not the client's.
		expect(lines).toContain('room 1: someone left after 27.6 s, code 4409 (1 in voice)');
		expect(other.pending()).toContainEqual({ notice: 'left', peer: first.welcome!.peer });
		expect(again.welcome!.peers.map(({ peer }) => peer)).toEqual([other.welcome!.peer]);
		const pages = [again, other];
		for (let member = 2; member < MAX_PEOPLE; member += 1) {
			const page = new Page(voice, member);
			expect((await page.hello()).ok).toBe(true);
			pages.push(page);
		}
		expect(voice.counts).toEqual({ rooms: 1, people: MAX_PEOPLE });
		const extra = new Page(voice, MAX_PEOPLE);
		expect(await extra.hello()).toEqual({ id: 1, ok: false, error: 'too-many' });
		clock += 0.9;
		pages[0].leave(1006);
		for (const page of pages.slice(1)) page.leave();
		await settle();
		expect(voice.counts).toEqual({ rooms: 0, people: 0 });
		expect(lines).toContain(
			`room 1: someone left after 0.9 s, code 1006 (${MAX_PEOPLE - 1} in voice)`
		);
		// The owner's counts: one room, everyone let in, departures by code.
		expect(voice.tally).toMatchObject({
			rooms: 0,
			people: 0,
			rooms_opened: 1,
			joins: MAX_PEOPLE + 1,
			refused: { 'too-many': 1 },
			left: { '4409': 1, '1006': 1, '1001': MAX_PEOPLE - 1 }
		});
		expect(voice.tally.since).toBeLessThan(clock);
	});
});

describe('the group, over the wire', () => {
	it('lets people make the group, join it and leave it, everyone agreeing at each step', async () => {
		const voice = service();
		const [a, b, c] = [new Page(voice, 0), new Page(voice, 4), new Page(voice, 7)];
		await a.hello();
		expect(await a.joinGroup()).toBe(0);
		await b.hello();
		expect(b.welcome!.groupInfo).not.toBeNull();
		expect(await b.joinGroup()).toBe(1);
		// The first page applies the newcomer's commit.
		expect(await a.apply(await a.notices())).toEqual([]);
		const two = await agree([a, b]);
		await c.hello();
		expect(await c.joinGroup()).toBe(2);
		await a.apply(await a.notices());
		await b.apply(await b.notices());
		const three = await agree([a, b, c]);
		expect(three).not.toBe(two);
		expect(a.member!.roster().map(({ identity }) => identity)).toEqual([who(0), who(4), who(7)]);

		// b leaves: the service proposes their removal, and the lowest leaf commits it.
		const left = b.member!;
		b.leave();
		for (const page of [a, c]) {
			const rest = await page.apply(await page.notices(2));
			expect(rest).toEqual([{ notice: 'left', peer: b.welcome!.peer }]);
			expect(page.member!.pendingRemovals()).toEqual([1]);
		}
		expect(a.member!.commitRank()).toBe(0);
		expect(c.member!.commitRank()).toBe(1);
		const committed = await a.commit();
		expect(committed).toMatchObject({ ok: true, epoch: 3, leaf: null });
		await c.apply(await c.notices());
		const after = await agree([a, c]);
		expect(after).not.toBe(three);
		expect(hex(await left.baseKey())).not.toBe(after);
		a.leave();
		c.leave();
	});

	it('passes on who has muted themself or deafened, to everyone else and to newcomers', async () => {
		const voice = service();
		const [a, b] = [new Page(voice, 0), new Page(voice, 3)];
		await a.hello();
		const leaf = await a.joinGroup();
		await b.hello();
		await b.joinGroup();
		await a.apply(await a.notices());
		expect((await a.ask('status', { muted: true, deafened: false })).ok).toBe(true);
		expect(await b.apply(await b.notices())).toEqual([
			{
				notice: 'peer',
				peer: { peer: a.welcome!.peer, leaf, producer: null, muted: true, deafened: false }
			}
		]);
		// Saying the same again tells nobody anything.
		await a.ok('status', { muted: true, deafened: false });
		await settle();
		expect(b.pending()).toEqual([]);
		expect(a.pending()).toEqual([]);
		// A newcomer hears it in the welcome.
		const c = new Page(voice, 5);
		await c.hello();
		expect(c.welcome!.peers.find((one) => one.peer === a.welcome!.peer)).toMatchObject({
			muted: true,
			deafened: false
		});
		await a.ok('status', { muted: true, deafened: true });
		expect((await c.notices()).find((one) => one.notice === 'peer')).toMatchObject({
			peer: { peer: a.welcome!.peer, muted: true, deafened: true }
		});
		// Listening only: named while true, and left out again once it is not.
		await a.ok('status', { muted: false, deafened: false, listening: true });
		expect((await c.notices()).find((one) => one.notice === 'peer')).toEqual({
			notice: 'peer',
			peer: {
				peer: a.welcome!.peer,
				leaf,
				producer: null,
				muted: false,
				deafened: false,
				listening: true
			}
		});
		await a.ok('status', { muted: false, deafened: false, listening: false });
		expect((await c.notices()).find((one) => one.notice === 'peer')).toEqual({
			notice: 'peer',
			peer: { peer: a.welcome!.peer, leaf, producer: null, muted: false, deafened: false }
		});
		// Anything but booleans is refused.
		for (const bad of [
			{ muted: 'yes', deafened: false },
			{ muted: true },
			{ muted: false, deafened: false, listening: 1 }
		]) {
			expect(await a.ask('status', bad as never)).toMatchObject({
				ok: false,
				error: 'bad-request'
			});
		}
		for (const page of [a, b, c]) page.leave();
	});

	it('accepts the first commit for an epoch and gives the loser what to start again from', async () => {
		const voice = service();
		const pages = [0, 1, 2, 3].map((member) => new Page(voice, member));
		for (const page of pages) {
			await page.hello();
			await page.joinGroup();
			for (const other of pages)
				if (other !== page && other.member) await other.apply(other.pending());
		}
		await settle();
		for (const page of pages) await page.apply(page.pending());
		await agree(pages);
		// Member 1 goes, and the two members ahead of everyone both commit at once.
		pages[1].leave();
		const [a, c, d] = [pages[0], pages[2], pages[3]];
		for (const page of [a, c, d]) await page.apply(await page.notices(2));
		const answers = await Promise.all([a.commit(), c.commit()]);
		expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
		const lost = answers.find(({ ok }) => !ok)!;
		expect(lost).toMatchObject({ ok: false, error: 'epoch-taken' });
		expect((lost as { groupInfo: string }).groupInfo).toBeTruthy();
		// The loser applies the winner's commit, which the service passed on.
		for (const page of [a, c, d]) await page.apply(page.pending());
		await agree([a, c, d]);
		// Two newcomers at once: one wins the epoch, the other joins again from the next.
		const [e, f] = [new Page(voice, 5), new Page(voice, 6)];
		await e.hello();
		await f.hello();
		const leaves = await Promise.all([e.joinGroup(), f.joinGroup()]);
		expect(leaves.sort()).toEqual([1, 4]);
		await settle();
		for (const page of [a, c, d, e, f]) await page.apply(page.pending());
		await agree([a, c, d, e, f]);
		for (const page of [a, c, d, e, f]) page.leave();
	});

	it('proposes the removal of a reloaded client’s old leaf', async () => {
		const voice = service();
		const a = new Page(voice, 0);
		const b = new Page(voice, 1);
		await a.hello();
		await a.joinGroup();
		await b.hello();
		await b.joinGroup();
		await a.apply(await a.notices());
		// a's client reloads: a new socket for member 0, a new MLS member under a new key.
		const back = new Page(voice, 0);
		await back.hello();
		expect(a.closed?.code).toBe(CLOSE.replaced);
		expect(await b.apply(await b.notices(2))).toEqual([{ notice: 'left', peer: a.welcome!.peer }]);
		expect(b.member!.pendingRemovals()).toEqual([0]);
		expect(await back.joinGroup()).toBe(2);
		// The join took the epoch, so the service proposed the removal again, to the newcomer too.
		await b.apply(await b.notices(2));
		await back.apply(back.pending());
		expect(b.member!.pendingRemovals()).toEqual([0]);
		expect(back.member!.pendingRemovals()).toEqual([0]);
		expect(b.member!.commitRank()).toBe(0);
		expect(back.member!.commitRank()).toBe(1);
		const answer = await b.commit();
		expect(answer.ok).toBe(true);
		await back.apply(await back.notices());
		await agree([b, back]);
		expect(back.member!.roster().map(({ leaf }) => leaf)).toEqual([1, 2]);
		b.leave();
		back.leave();
	});

	it('starts a new group when everyone in the old one has gone', async () => {
		const voice = service();
		const a = new Page(voice, 0);
		await a.hello();
		await a.joinGroup();
		const b = new Page(voice, 1);
		await b.hello();
		const old = b.welcome!.groupInfo;
		expect(old).not.toBeNull();
		a.leave();
		await b.notices();
		// b's join from the old GroupInfo finds no group, and b makes the next one.
		expect(await b.joinGroup()).toBe(0);
		expect(b.member!.roster().map(({ identity }) => identity)).toEqual([who(1)]);
		b.leave();
	});
});

describe('a locked room (P1.5)', () => {
	const room = 'Rm1x-2_lock1';
	const secret = (fill: number) => pskFromLink(room, new Uint8Array(16).fill(fill));

	it('goes back an epoch when its members refuse a newcomer with the wrong Room Secret', async () => {
		const voice = service();
		const [a, b, wrong, none, c] = [0, 1, 2, 3, 4].map((member) => new Page(voice, member));
		for (const page of [a, b, c]) page.psk = await secret(7);
		wrong.psk = await secret(8);
		await a.hello(a.token(room), room);
		await a.joinGroup();
		await b.hello(b.token(room), room);
		await b.joinGroup();
		await a.applyRefusing(await a.notices());
		await agree([a, b]);
		for (const stranger of [wrong, none]) {
			await stranger.hello(stranger.token(room), room);
			// The service cannot tell: it accepts the join at epoch 2.
			expect(await stranger.joinGroup()).toBe(2);
			// a refuses it first: one of two is not enough.
			await a.applyRefusing(await a.notices());
			await settle();
			expect(stranger.closed).toBeNull();
			// b refuses it too: the room goes back to epoch 1, and the newcomer is told.
			await b.applyRefusing(await b.notices());
			await settle();
			expect(stranger.closed?.code).toBe(CLOSE.mismatch);
			for (const page of [a, b]) {
				expect(await page.applyRefusing(await page.notices())).toEqual([
					{ notice: 'left', peer: stranger.welcome!.peer }
				]);
				expect(page.member!.epoch).toBe(1n);
				expect(page.member!.pendingRemovals()).toEqual([]);
			}
		}
		// Someone with the room's secret joins from epoch 1, and everyone agrees.
		await c.hello(c.token(room), room);
		expect(c.welcome!.groupInfo).not.toBeNull();
		expect(await c.joinGroup()).toBe(2);
		for (const page of [a, b]) await page.applyRefusing(await page.notices());
		await agree([a, b, c]);
		expect(a.member!.epoch).toBe(2n);
		for (const page of [a, b, c]) page.leave();
	});

	it('drops whoever joined on top of the refused epoch, and has them back', async () => {
		const voice = service();
		const [a, wrong, late] = [0, 1, 2].map((member) => new Page(voice, member));
		a.psk = await secret(7);
		wrong.psk = await secret(8);
		late.psk = await secret(8);
		await a.hello(a.token(room), room);
		await a.joinGroup();
		await wrong.hello(wrong.token(room), room);
		expect(await wrong.joinGroup()).toBe(1);
		// Someone holding the newcomer's secret joins at epoch 2, on top of it.
		await late.hello(late.token(room), room);
		expect(await late.joinGroup()).toBe(2);
		await wrong.apply(await wrong.notices());
		// A refusal from the newcomer itself, or from one member of two (a and
		// the newcomer it refused, for late's join), changes nothing.
		expect(await a.ask('group.refuse', { epoch: 2 })).toMatchObject({ ok: true });
		expect(await wrong.ask('group.refuse', { epoch: 1 })).toMatchObject({ ok: true });
		expect(await a.ask('group.refuse', { epoch: 0 })).toMatchObject({
			ok: false,
			error: 'bad-request'
		});
		await settle();
		expect(wrong.closed).toBeNull();
		// a, alone in epoch 0, refuses the join: back to epoch 0.
		await a.applyRefusing(await a.notices());
		await settle();
		expect(wrong.closed?.code).toBe(CLOSE.mismatch);
		expect(late.closed?.code).toBe(CLOSE.restarting);
		expect(a.member!.epoch).toBe(0n);
		const back = new Page(voice, 3);
		back.psk = await secret(7);
		await back.hello(back.token(room), room);
		expect(await back.joinGroup()).toBe(1);
		await a.apply(await a.notices());
		await agree([a, back]);
		a.leave();
		back.leave();
	});
});

describe('audio, through the room', () => {
	it('carries a member’s audio to the others, and nobody else’s', async () => {
		const voice = service();
		const [a, b] = [new Page(voice, 0), new Page(voice, 1)];
		await a.hello();
		const send = await a.ok('transport.create', { direction: 'send' });
		expect(send.iceCandidates.length).toBeGreaterThan(0);
		expect(send.iceCandidates.every(({ address }) => address === '127.0.0.1')).toBe(true);
		expect(new Set(send.iceCandidates.map(({ protocol }) => protocol))).toEqual(
			new Set(['udp', 'tcp'])
		);
		expect((await a.ask('transport.create', { direction: 'send' })).ok).toBe(false);
		// Nothing is sent before the client is in the group.
		expect(
			await a.ask('produce', { transport: send.transport, rtpParameters: OPUS(1111) as never })
		).toMatchObject({
			ok: false,
			error: 'not-allowed'
		});
		const leaf = await a.joinGroup();
		// Nor with audio levels on the wire.
		expect(
			await a.ask('produce', {
				transport: send.transport,
				rtpParameters: OPUS(1111, [{ uri: AUDIO_LEVEL_URI, id: 10 }]) as never
			})
		).toMatchObject({ ok: false, error: 'not-allowed' });
		const { producer } = await a.ok('produce', {
			transport: send.transport,
			rtpParameters: OPUS(1111) as never
		});
		expect(
			(await a.ask('produce', { transport: send.transport, rtpParameters: OPUS(2222) as never })).ok
		).toBe(false);

		await b.hello();
		expect(b.welcome!.peers).toEqual([
			{ peer: a.welcome!.peer, leaf, producer, muted: false, deafened: false }
		]);
		const recv = await b.ok('transport.create', { direction: 'recv' });
		const consumed = await b.ok('consume', {
			transport: recv.transport,
			producer,
			rtpCapabilities: b.welcome!.routerRtpCapabilities
		});
		expect(consumed.producer).toBe(producer);
		expect(consumed.rtpParameters.codecs[0].mimeType).toBe('audio/opus');
		expect(consumed.rtpParameters.headerExtensions!.map(({ uri }) => uri)).not.toContain(
			AUDIO_LEVEL_URI
		);
		await b.ok('consumer.resume', { consumer: consumed.consumer });
		await b.ok('consumer.pause', { consumer: consumed.consumer });
		// A client cannot consume the same audio twice, or what nobody sends.
		expect(
			(
				await b.ask('consume', {
					transport: recv.transport,
					producer,
					rtpCapabilities: b.welcome!.routerRtpCapabilities
				})
			).ok
		).toBe(false);
		expect(
			(
				await b.ask('consume', {
					transport: recv.transport,
					producer: 'nobody',
					rtpCapabilities: b.welcome!.routerRtpCapabilities
				})
			).ok
		).toBe(false);
		expect((await b.ask('consumer.resume', { consumer: 'nobody' })).ok).toBe(false);
		expect(
			(await b.ask('transport.connect', { transport: 'nobody', dtlsParameters: {} as never })).ok
		).toBe(false);

		// b joins the group and sends: a hears of it, with b's leaf.
		const bLeaf = await b.joinGroup();
		const bSend = await b.ok('transport.create', { direction: 'send' });
		const bProducer = (
			await b.ok('produce', { transport: bSend.transport, rtpParameters: OPUS(3333) as never })
		).producer;
		const told = (await a.notices(2)).filter((n) => n.notice === 'producer');
		expect(told).toEqual([
			{
				notice: 'producer',
				peer: {
					peer: b.welcome!.peer,
					leaf: bLeaf,
					producer: bProducer,
					muted: false,
					deafened: false
				}
			}
		]);
		await a.ok('producer.pause', {});
		await a.ok('producer.resume', {});

		// a leaves: b's consumer of a's audio ends, then b hears a has gone.
		a.leave();
		const notices = await b.notices(2);
		expect(notices.slice(0, 2)).toEqual([
			{ notice: 'consumer.closed', consumer: consumed.consumer },
			{ notice: 'left', peer: a.welcome!.peer }
		]);
		await settle();
		expect(b.pending().filter(({ notice }) => notice === 'consumer.closed')).toEqual([]);
		b.leave();
	});

	it('starts the media server again under a new public address, keeping the group', async () => {
		const voice = service();
		const a = new Page(voice, 0);
		await a.hello();
		await a.joinGroup();
		const before = await a.ok('transport.create', { direction: 'send' });
		await media.announce('192.0.2.10');
		expect(await a.notices()).toEqual([{ notice: 'media.reset' }]);
		expect(
			(
				await a.ask('transport.connect', {
					transport: before.transport,
					dtlsParameters: {} as never
				})
			).ok
		).toBe(false);
		const after = await a.ok('transport.create', { direction: 'send' });
		expect(after.iceCandidates.every(({ address }) => address === '192.0.2.10')).toBe(true);
		expect(a.member!.epoch).toBe(0n);
		await media.announce(null);
		a.leave();
	});
});

describe("the room server's word on who is in voice", () => {
	const listOf = (at: number, members: number[], blocks: [number, number][] = []): MemberList => ({
		room: ROOM,
		at,
		members: members.map((member) => ({ member, publicRef: who(member).publicRef })),
		blocks: blocks.map(([a, b]) => [who(a).publicRef, who(b).publicRef] as [string, string]),
		silenced: []
	});

	it('lets in only who the room lists, and takes out at once whoever leaves the list', async () => {
		const voice = service();
		const [a, b, c] = [new Page(voice, 0), new Page(voice, 1), new Page(voice, 2)];
		for (const page of [a, b, c]) {
			await page.hello();
			await page.joinGroup();
			for (const other of [a, b, c])
				if (other !== page && other.member) await other.apply(other.pending());
		}
		await settle();
		for (const page of [a, b, c]) await page.apply(page.pending());
		const before = await agree([a, b, c]);
		expect(await voice.members(listOf(1, [0, 1, 2]))).toBe(true);
		// Someone the list does not name is refused, though their token is genuine.
		const stranger = new Page(voice, 5);
		expect(await stranger.hello()).toEqual({ id: 1, ok: false, error: 'not-member' });
		expect(stranger.closed?.code).toBe(CLOSE.removedFromRoom);
		// c leaves the room (or is kicked): the next list leaves them out, and they are taken out.
		expect(await voice.members(listOf(2, [0, 1]))).toBe(true);
		expect(c.closed?.code).toBe(CLOSE.removedFromRoom);
		for (const page of [a, b]) {
			const rest = await page.apply(await page.notices(2));
			expect(rest).toEqual([{ notice: 'left', peer: c.welcome!.peer }]);
		}
		expect((await a.commit()).ok).toBe(true);
		await b.apply(await b.notices());
		const after = await agree([a, b]);
		expect(after).not.toBe(before);
		expect(hex(await c.member!.baseKey())).not.toBe(after);
		// An older list changes nothing.
		expect(await voice.members(listOf(1, [0, 1, 2]))).toBe(false);
		const again = new Page(voice, 2);
		expect(await again.hello()).toMatchObject({ ok: false, error: 'not-member' });
		// The list that empties the room takes out everyone.
		expect(await voice.members(listOf(3, []))).toBe(true);
		expect([a.closed?.code, b.closed?.code]).toEqual([
			CLOSE.removedFromRoom,
			CLOSE.removedFromRoom
		]);
		await settle();
		expect(voice.counts).toEqual({ rooms: 0, people: 0 });
		expect(lines).toContain('refused a socket: not a member');
	});

	it('never lets two people hear each other once either has blocked the other', async () => {
		const voice = service();
		await voice.members(listOf(clock * 1000, [0, 1, 2]));
		const [a, b, c] = [new Page(voice, 0), new Page(voice, 1), new Page(voice, 2)];
		const producers: string[] = [];
		const receivers: string[] = [];
		for (const page of [a, b, c]) {
			await page.hello();
			await page.joinGroup();
			const send = await page.ok('transport.create', { direction: 'send' });
			producers.push(
				(
					await page.ok('produce', {
						transport: send.transport,
						rtpParameters: OPUS(7000 + page.identity.member) as never
					})
				).producer
			);
			receivers.push((await page.ok('transport.create', { direction: 'recv' })).transport);
		}
		const consume = (page: Page, index: number, from: number) =>
			page.ask('consume', {
				transport: receivers[index],
				producer: producers[from],
				rtpCapabilities: page.welcome!.routerRtpCapabilities
			});
		const heard = (await consume(b, 1, 0)) as unknown as { consumer: string };
		expect((await consume(c, 2, 0)).ok).toBe(true);
		b.pending();
		// b blocks a: b stops hearing a at once, and neither can hear the other again.
		expect(await voice.members(listOf(clock * 1000 + 1, [0, 1, 2], [[1, 0]]))).toBe(true);
		expect(b.pending()).toContainEqual({ notice: 'consumer.closed', consumer: heard.consumer });
		expect(await consume(b, 1, 0)).toMatchObject({ ok: false, error: 'not-allowed' });
		expect(await consume(a, 0, 1)).toMatchObject({ ok: false, error: 'not-allowed' });
		// Everyone else hears both, and nobody left the room.
		expect((await consume(c, 2, 1)).ok).toBe(true);
		expect((await consume(a, 0, 2)).ok).toBe(true);
		expect([a, b, c].map((page) => page.closed)).toEqual([null, null, null]);
		for (const page of [a, b, c]) page.leave();
	});
});

describe('people silenced, and limits on guests', () => {
	const listOf = (at: number, silenced: [number, number][] = []): MemberList => ({
		room: ROOM,
		at,
		members: [0, 1, 2].map((member) => ({ member, publicRef: who(member).publicRef })),
		blocks: [],
		silenced: silenced.map(([member, until]) => [who(member).publicRef, until] as [string, number])
	});

	// Three people in the group, each sending and each with a receive transport.
	async function room(voice: VoiceService) {
		const pages = [new Page(voice, 0), new Page(voice, 1), new Page(voice, 2)];
		const producers: string[] = [];
		const receivers: string[] = [];
		const senders: string[] = [];
		for (const page of pages) {
			await page.hello();
			await page.joinGroup();
			const send = await page.ok('transport.create', { direction: 'send' });
			senders.push(send.transport);
			producers.push(
				(
					await page.ok('produce', {
						transport: send.transport,
						rtpParameters: OPUS(8000 + page.identity.member) as never
					})
				).producer
			);
			receivers.push((await page.ok('transport.create', { direction: 'recv' })).transport);
		}
		const consume = (index: number, from: number) =>
			pages[index].ask('consume', {
				transport: receivers[index],
				producer: producers[from],
				rtpCapabilities: pages[index].welcome!.routerRtpCapabilities
			});
		return { pages, producers, senders, consume };
	}

	it('stops a silenced person being heard at once, lets them listen, and lets them speak when it ends', async () => {
		const voice = service();
		await voice.members(listOf(clock * 1000));
		const { pages, senders, consume } = await room(voice);
		const [a, b, c] = pages;
		const heardByB = (await consume(1, 0)) as unknown as { consumer: string };
		const heardByC = (await consume(2, 0)) as unknown as { consumer: string };
		for (const page of pages) page.pending();
		// A moderator silences a: their audio ends for everyone, and their client hears until when.
		const until = clock * 1000 + 300;
		expect(await voice.members(listOf(clock * 1000 + 1, [[0, until]]))).toBe(true);
		expect(b.pending()).toContainEqual({ notice: 'consumer.closed', consumer: heardByB.consumer });
		expect(c.pending()).toContainEqual({ notice: 'consumer.closed', consumer: heardByC.consumer });
		expect(a.pending()).toEqual([{ notice: 'silenced', until }]);
		expect(
			await a.ask('produce', { transport: senders[0], rtpParameters: OPUS(8100) as never })
		).toMatchObject({ ok: false, error: 'not-allowed' });
		expect(await consume(1, 0)).toMatchObject({ ok: false, error: 'unknown' });
		// They still hear everyone, and nobody left the room.
		expect((await consume(0, 1)).ok).toBe(true);
		expect((await consume(0, 2)).ok).toBe(true);
		expect(pages.map((page) => page.closed)).toEqual([null, null, null]);
		expect(lines.some((line) => line.endsWith('someone is silenced'))).toBe(true);
		// When it ends, their client hears so, and they may send again.
		clock += 1;
		expect(await a.notices()).toEqual([{ notice: 'silenced', until: null }]);
		expect(
			(await a.ask('produce', { transport: senders[0], rtpParameters: OPUS(8101) as never })).ok
		).toBe(true);
		clock -= 1;
		for (const page of pages) page.leave();
	});

	it('tells a client that joins while silenced, and one a moderator lets speak again', async () => {
		const voice = service();
		const until = (clock + 3600) * 1000;
		await voice.members(listOf(clock * 1000, [[1, until]]));
		const b = new Page(voice, 1);
		await b.hello();
		expect(b.welcome!.silenced).toBe(until);
		const a = new Page(voice, 0);
		await a.hello();
		expect(a.welcome!.silenced).toBeNull();
		await b.joinGroup();
		const send = await b.ok('transport.create', { direction: 'send' });
		expect(
			await b.ask('produce', { transport: send.transport, rtpParameters: OPUS(8200) as never })
		).toMatchObject({ ok: false, error: 'not-allowed' });
		b.pending();
		// The room's next list no longer names them: a moderator let them speak.
		expect(await voice.members(listOf(clock * 1000 + 1))).toBe(true);
		expect(b.pending()).toEqual([{ notice: 'silenced', until: null }]);
		expect(
			(await b.ask('produce', { transport: send.transport, rtpParameters: OPUS(8201) as never })).ok
		).toBe(true);
		for (const page of [a, b]) page.leave();
	});

	it('lets a guest say hello only so often, however many tokens they hold', async () => {
		const voice = new VoiceService({
			key,
			media,
			log: (line) => lines.push(line),
			now: () => clock,
			guestHellos: { burst: 2, perSecond: 1e-6 }
		});
		for (let tries = 0; tries < 2; tries += 1) {
			const page = new Page(voice, 4);
			expect((await page.hello()).ok).toBe(true);
			page.leave();
		}
		const third = new Page(voice, 4);
		expect(await third.hello()).toEqual({ id: 1, ok: false, error: 'too-many' });
		expect(third.closed?.code).toBe(CLOSE.rate);
		// Someone else is not held back by it.
		const other = new Page(voice, 5);
		expect((await other.hello()).ok).toBe(true);
		other.leave();
		expect(lines).toContain('refused a hello: too many from one guest');
	});

	it('closes a socket that has not said hello in time', async () => {
		const voice = new VoiceService({
			key,
			media,
			log: (line) => lines.push(line),
			now: () => clock,
			helloMs: 100
		});
		const silent = new Page(voice, 6);
		const prompt = new Page(voice, 7);
		await prompt.hello();
		await new Promise((resolve) => setTimeout(resolve, 250));
		expect(silent.closed).toEqual({ code: CLOSE.protocol, reason: 'no hello' });
		expect(prompt.closed).toBeNull();
		expect(lines).toContain('closed a socket that said no hello');
		expect(voice.tally).toMatchObject({ joins: 1, dropped: 1 });
		prompt.leave();
	});

	it('limits what one guest sends across all their sockets', async () => {
		const voice = new VoiceService({
			key,
			media,
			log: (line) => lines.push(line),
			now: () => clock,
			guestMessages: { burst: 6, perSecond: 1e-6 }
		});
		// One guest in two rooms, a socket in each.
		const here = new Page(voice, 3);
		const there = new Page(voice, 3);
		await here.hello();
		await there.hello(there.token('Rc2y-3_zA1bR'), 'Rc2y-3_zA1bR');
		for (let sent = 0; sent < 3; sent += 1)
			await here.ok('status', { muted: false, deafened: false });
		for (let sent = 0; sent < 3; sent += 1) {
			await there.ok('status', { muted: false, deafened: false });
		}
		expect(here.closed).toBeNull();
		there.raw(JSON.stringify({ id: 99, type: 'status', muted: true, deafened: false }));
		expect(there.closed?.code).toBe(CLOSE.rate);
		here.leave();
	});
});

describe('recovery and capacity', () => {
	const capped = (limits: { maxRooms?: number; maxPeople?: number }) =>
		new VoiceService({ key, media, log: (line) => lines.push(line), now: () => clock, ...limits });

	it('gives a transport new ICE credentials, and leaves what is on it alone', async () => {
		const voice = service();
		const a = new Page(voice, 0);
		await a.hello();
		await a.joinGroup();
		const send = await a.ok('transport.create', { direction: 'send' });
		const { producer } = await a.ok('produce', {
			transport: send.transport,
			rtpParameters: OPUS(4444) as never
		});
		const again = await a.ok('transport.restart', { transport: send.transport });
		expect(again.iceParameters.usernameFragment).not.toBe(send.iceParameters.usernameFragment);
		expect(again.iceParameters.password).not.toBe(send.iceParameters.password);
		expect(again.iceParameters.iceLite).toBe(true);
		// Counted for the owner (P6.2), as nothing more than a number.
		expect(voice.tally.ice_restarts).toBe(1);
		// The producer is still there: a second is refused as before.
		expect(
			await a.ask('produce', { transport: send.transport, rtpParameters: OPUS(5555) as never })
		).toMatchObject({ ok: false, error: 'too-many' });
		await a.ok('producer.pause', {});
		expect(producer).toBeTruthy();
		// Only a transport of one's own.
		expect(await a.ask('transport.restart', { transport: 'nobody' })).toMatchObject({
			ok: false,
			error: 'unknown'
		});
		a.leave();
	});

	it('carries only as many people as it is set to, and says it is full', async () => {
		const voice = capped({ maxPeople: 3 });
		const pages = [new Page(voice, 0), new Page(voice, 1)];
		for (const page of pages) expect((await page.hello()).ok).toBe(true);
		const elsewhere = new Page(voice, 0);
		expect((await elsewhere.hello(elsewhere.token('other-room'), 'other-room')).ok).toBe(true);
		// A fourth person, in either room, finds voice full.
		const fourth = new Page(voice, 2);
		expect(await fourth.hello()).toEqual({ id: 1, ok: false, error: 'full' });
		expect(fourth.closed?.code).toBe(CLOSE.full);
		const fifth = new Page(voice, 1);
		expect((await fifth.hello(fifth.token('other-room'), 'other-room')).ok).toBe(false);
		expect(fifth.closed?.code).toBe(CLOSE.full);
		expect(voice.counts).toEqual({ rooms: 2, people: 3 });
		// A client that comes back as its own member is not one more person.
		const reloaded = new Page(voice, 1);
		expect((await reloaded.hello()).ok).toBe(true);
		expect(pages[1].closed?.code).toBe(CLOSE.replaced);
		// When someone leaves, there is room again.
		elsewhere.leave();
		await settle();
		const next = new Page(voice, 2);
		expect((await next.hello()).ok).toBe(true);
		expect(lines).toContain('refused a hello: voice is full');
		for (const page of [pages[0], reloaded, next]) page.leave();
		await settle();
		expect(voice.counts).toEqual({ rooms: 0, people: 0 });
	});

	it('opens only as many rooms as it is set to', async () => {
		const voice = capped({ maxRooms: 2 });
		const first = new Page(voice, 0);
		expect((await first.hello(first.token('room-one'), 'room-one')).ok).toBe(true);
		const second = new Page(voice, 0);
		expect((await second.hello(second.token('room-two'), 'room-two')).ok).toBe(true);
		const third = new Page(voice, 0);
		expect(await third.hello(third.token('room-three'), 'room-three')).toEqual({
			id: 1,
			ok: false,
			error: 'full'
		});
		expect(third.closed?.code).toBe(CLOSE.full);
		// Someone else in a room that is open still gets in.
		const joiner = new Page(voice, 1);
		expect((await joiner.hello(joiner.token('room-one'), 'room-one')).ok).toBe(true);
		// A room that closes makes way for another.
		second.leave();
		await settle();
		const later = new Page(voice, 0);
		expect((await later.hello(later.token('room-three'), 'room-three')).ok).toBe(true);
		expect(lines).toContain('refused a hello: every room is taken');
		for (const page of [first, joiner, later]) page.leave();
		await settle();
		expect(voice.counts).toEqual({ rooms: 0, people: 0 });
	});

	it('does not leave a room open for someone it then refused', async () => {
		const voice = capped({ maxRooms: 1 });
		await voice.members({
			room: ROOM,
			at: clock * 1000,
			members: [{ member: 0, publicRef: who(0).publicRef }],
			blocks: [],
			silenced: []
		});
		// Member 3 holds a token, but the room no longer lists them.
		const gone = new Page(voice, 3);
		expect(await gone.hello()).toMatchObject({ ok: false, error: 'not-member' });
		expect(voice.counts).toEqual({ rooms: 0, people: 0 });
		// The one room the service may open is still free.
		const listed = new Page(voice, 0);
		expect((await listed.hello()).ok).toBe(true);
		listed.leave();
		await settle();
	});

	it('sends everyone away when the media worker dies, and has them back on the next one', async () => {
		const voice = service();
		const [a, b] = [new Page(voice, 0), new Page(voice, 1)];
		await a.hello();
		await a.joinGroup();
		await b.hello();
		await b.joinGroup();
		const send = await a.ok('transport.create', { direction: 'send' });
		await a.ok('produce', { transport: send.transport, rtpParameters: OPUS(6666) as never });
		const before = media.slots[0].worker.pid;
		const died = performance.now();
		process.kill(before, 'SIGKILL');
		await expect.poll(() => [a.closed?.code, b.closed?.code]).toEqual([1012, 1012]);
		expect(voice.counts).toEqual({ rooms: 0, people: 0 });
		// Clients come back at once: their hello waits for the worker, not the other
		// way about, and the room, the group and the audio are all made anew.
		const [c, d] = [new Page(voice, 0), new Page(voice, 1)];
		expect((await c.hello()).ok).toBe(true);
		const back = performance.now() - died;
		expect(media.alive).toBe(true);
		expect(media.slots[0].worker.pid).not.toBe(before);
		expect(c.welcome!.groupInfo).toBeNull();
		expect(await c.joinGroup()).toBe(0);
		await d.hello();
		expect(await d.joinGroup()).toBe(1);
		await c.apply(await c.notices());
		await agree([c, d]);
		const again = await c.ok('transport.create', { direction: 'send' });
		expect(
			(await c.ok('produce', { transport: again.transport, rtpParameters: OPUS(7777) as never }))
				.producer
		).toBeTruthy();
		expect(back).toBeLessThan(5000);
		expect(lines.some((line) => line.startsWith('media worker 0 died'))).toBe(true);
		expect(voice.tally.media_deaths).toBe(1);
		expect(lines).toContain('media worker 0 started again');
		c.leave();
		d.leave();
		await settle();
	});
});

describe('speakers at once (Q-5)', () => {
	it('carries at most sixteen unpaused producers in a room; the rest listen, and take a turn when one stops', async () => {
		const voice = service();
		const pages: Page[] = [];
		const sends: string[] = [];
		for (let member = 0; member <= MAX_SPEAKERS + 1; member += 1) {
			const page = new Page(voice, member);
			await page.hello();
			// Each joins from the service's latest GroupInfo; nobody needs to apply the others' joins.
			await page.joinGroup();
			sends.push((await page.ok('transport.create', { direction: 'send' })).transport);
			pages.push(page);
		}
		for (let at = 0; at < MAX_SPEAKERS; at += 1) {
			await pages[at].ok('produce', {
				transport: sends[at],
				rtpParameters: OPUS(9000 + at) as never
			});
		}
		// A seventeenth speaker is refused; a producer paused from the start, as a
		// walkie-talkie's is until its key is pressed, is not a speaker.
		const late = pages[MAX_SPEAKERS];
		expect(
			await late.ask('produce', {
				transport: sends[MAX_SPEAKERS],
				rtpParameters: OPUS(9100) as never
			})
		).toMatchObject({ ok: false, error: 'too-many' });
		await late.ok('produce', {
			transport: sends[MAX_SPEAKERS],
			rtpParameters: OPUS(9101) as never,
			paused: true
		});
		const last = pages[MAX_SPEAKERS + 1];
		await last.ok('produce', {
			transport: sends[MAX_SPEAKERS + 1],
			rtpParameters: OPUS(9102) as never,
			paused: true
		});
		expect(await late.ask('producer.resume', {})).toMatchObject({ ok: false, error: 'too-many' });
		// Someone lets go of their key: the next takes the turn, and the one after still waits.
		await pages[0].ok('producer.pause', {});
		await late.ok('producer.resume', {});
		expect(await last.ask('producer.resume', {})).toMatchObject({ ok: false, error: 'too-many' });
		// Pausing and resuming one's own unpaused producer changes nothing.
		await late.ok('producer.resume', {});
		// Someone sending leaves: their turn is free.
		pages[1].leave();
		await settle();
		await last.ok('producer.resume', {});
		expect(
			await pages[0].ask('produce', { transport: sends[0], rtpParameters: OPUS(9103) as never })
		).toMatchObject({ ok: false, error: 'too-many' });
		expect(
			await late.ask('produce', {
				transport: sends[MAX_SPEAKERS],
				rtpParameters: OPUS(9104) as never,
				paused: 'yes' as never
			})
		).toMatchObject({ ok: false });
		for (const page of pages) page.leave();
		await settle();
	}, 30_000);
});

describe('speakers at once in a large room (Q-15)', () => {
	it('caps sixteen up to twenty-five people and eight beyond, keeping whoever already sends', async () => {
		expect([1, 2, LARGE_ROOM].map(speakerCap)).toEqual([MAX_SPEAKERS, MAX_SPEAKERS, MAX_SPEAKERS]);
		expect([LARGE_ROOM + 1, MAX_PEOPLE].map(speakerCap)).toEqual([
			LARGE_ROOM_SPEAKERS,
			LARGE_ROOM_SPEAKERS
		]);
		const voice = service();
		// Ten talkers, in the group with a send transport; the rest of the room only listens.
		const talkers: Page[] = [];
		const sends: string[] = [];
		for (let member = 0; member < 10; member += 1) {
			const page = new Page(voice, member);
			await page.hello();
			await page.joinGroup();
			sends.push((await page.ok('transport.create', { direction: 'send' })).transport);
			talkers.push(page);
		}
		// Nine talk while the room holds 25 people or fewer.
		const listeners: Page[] = [];
		for (let member = 10; member < LARGE_ROOM; member += 1) {
			const page = new Page(voice, member);
			expect((await page.hello()).ok).toBe(true);
			listeners.push(page);
		}
		for (let at = 0; at < 9; at += 1) {
			await talkers[at].ok('produce', {
				transport: sends[at],
				rtpParameters: OPUS(8000 + at) as never
			});
		}
		await talkers[9].ok('produce', {
			transport: sends[9],
			rtpParameters: OPUS(8009) as never,
			paused: true
		});
		// The twenty-sixth person: the cap is eight now. The nine sending keep sending,
		// and nobody starts until fewer than eight do.
		const crowd = new Page(voice, LARGE_ROOM);
		expect((await crowd.hello()).ok).toBe(true);
		listeners.push(crowd);
		expect(await talkers[9].ask('producer.resume', {})).toMatchObject({
			ok: false,
			error: 'too-many'
		});
		await talkers[0].ok('producer.pause', {});
		expect(await talkers[9].ask('producer.resume', {})).toMatchObject({
			ok: false,
			error: 'too-many'
		});
		await talkers[1].ok('producer.pause', {});
		await talkers[9].ok('producer.resume', {});
		expect(await talkers[0].ask('producer.resume', {})).toMatchObject({
			ok: false,
			error: 'too-many'
		});
		// The crowd thins to twenty-five: sixteen may send again.
		crowd.leave();
		await settle();
		await talkers[0].ok('producer.resume', {});
		await talkers[1].ok('producer.resume', {});
		for (const page of [...talkers, ...listeners]) page.leave();
		await settle();
	}, 30_000);
});

describe('the worker pool (Q-14)', () => {
	let pool: Media;
	beforeAll(async () => {
		pool = await Media.start({
			listenIps: ['127.0.0.1'],
			port: 0,
			workers: 2,
			announced: null,
			log: (line) => lines.push(line)
		});
	});
	afterAll(() => pool.close());
	const pooled = () =>
		new VoiceService({ key, media: pool, log: (line) => lines.push(line), now: () => clock });

	it('pins each room to the worker carrying the fewest, on that worker’s own port', async () => {
		const voice = pooled();
		const rooms = ['pool-a', 'pool-b', 'pool-c', 'pool-d'];
		const pages = rooms.map((room) => ({ room, page: new Page(voice, 0) }));
		const ports = new Map<string, Set<number>>();
		for (const { room, page } of pages) {
			expect((await page.hello(page.token(room), room)).ok).toBe(true);
			const send = await page.ok('transport.create', { direction: 'send' });
			ports.set(room, new Set(send.iceCandidates.map(({ port }) => port)));
		}
		expect(pool.slots.map((slot) => slot.rooms)).toEqual([2, 2]);
		// Two rooms on one worker share its ports; rooms on the other worker use others.
		const [first, second, third, fourth] = rooms.map((room) => [...ports.get(room)!].sort().join());
		expect(new Set([first, third, second, fourth]).size).toBe(2);
		expect(first).not.toBe(second);
		expect(third).toBe(first);
		expect(fourth).toBe(second);
		expect(pool.workers).toEqual({ alive: 2, total: 2 });
		// A room that closes frees its worker for the next.
		pages[0].page.leave();
		await settle();
		expect(pool.slots.map((slot) => slot.rooms).sort()).toEqual([1, 2]);
		const next = new Page(voice, 0);
		expect((await next.hello(next.token('pool-e'), 'pool-e')).ok).toBe(true);
		expect(pool.slots.map((slot) => slot.rooms)).toEqual([2, 2]);
		for (const { page } of pages.slice(1)) page.leave();
		next.leave();
		await settle();
		expect(pool.slots.map((slot) => slot.rooms)).toEqual([0, 0]);
	});

	it('takes only the dead worker’s rooms with it, and starts another in its place', async () => {
		const voice = pooled();
		const [a, b] = [new Page(voice, 0), new Page(voice, 0)];
		await a.hello(a.token('crash-a'), 'crash-a');
		await b.hello(b.token('crash-b'), 'crash-b');
		await a.joinGroup();
		await b.joinGroup();
		expect(pool.slots.map((slot) => slot.rooms)).toEqual([1, 1]);
		const victim = pool.slots[0];
		const before = victim.worker.pid;
		process.kill(before, 'SIGKILL');
		await expect.poll(() => a.closed?.code ?? b.closed?.code).toBe(CLOSE.restarting);
		await settle();
		// One room ended, the other goes on, its group and its transports intact.
		const closed = [a, b].filter((page) => page.closed);
		const alive = [a, b].find((page) => !page.closed)!;
		expect(closed).toHaveLength(1);
		expect(voice.counts).toEqual({ rooms: 1, people: 1 });
		expect((await alive.ok('transport.create', { direction: 'send' })).transport).toBeTruthy();
		expect(alive.member!.epoch).toBe(0n);
		// The dead worker is replaced on its slot; its room comes back there or on the other.
		await expect.poll(() => victim.alive && victim.worker.pid !== before).toBe(true);
		const back = new Page(voice, 0);
		const room = closed[0] === a ? 'crash-a' : 'crash-b';
		expect((await back.hello(back.token(room), room)).ok).toBe(true);
		expect(back.welcome!.groupInfo).toBeNull();
		expect(pool.workers).toEqual({ alive: 2, total: 2 });
		expect(
			lines.some((line) => /^media worker \d died with 1 rooms open and 1 in voice$/.test(line))
		).toBe(true);
		alive.leave();
		back.leave();
		await settle();
	});
});

describe('the room server and the voice service together', () => {
	it('takes someone who leaves the room out of voice within a second, and the rest move on', async () => {
		const secret = new TextEncoder().encode('the room server and voice service together');
		const voice = new VoiceService({
			key: voiceKey(secret),
			media,
			log: (line) => lines.push(line),
			now: () => clock
		});
		const rooms = new Voice({
			secret,
			link: { send: async (list) => void (await voice.members(list)) },
			now: () => clock,
			log: { info: () => {}, warn: () => {} }
		});
		const people = [0, 1, 2].map((member) => ({ member, guestId: guestId(member) }));
		await rooms.update(ROOM, people);
		const pages: Page[] = [];
		for (const person of people) {
			const grant = await rooms.token(ROOM, person.guestId);
			const page = new Page(voice, person.member);
			expect((await page.hello(grant.token, ROOM)).ok).toBe(true);
			await page.joinGroup();
			for (const other of pages) await other.apply(other.pending());
			pages.push(page);
		}
		await settle();
		for (const page of pages) await page.apply(page.pending());
		const before = await agree(pages);
		// The third person leaves the room.
		const started = performance.now();
		await rooms.update(ROOM, people.slice(0, 2));
		await rooms.settled();
		expect(pages[2].closed?.code).toBe(CLOSE.removedFromRoom);
		expect(performance.now() - started).toBeLessThan(1000);
		const [a, b] = pages;
		for (const page of [a, b]) await page.apply(await page.notices(2));
		expect((await a.commit()).ok).toBe(true);
		await b.apply(await b.notices());
		expect(await agree([a, b])).not.toBe(before);
		// A token for the room is no use to them now.
		await expect(rooms.token(ROOM, people[2].guestId)).rejects.toMatchObject({ status: 403 });
		for (const page of [a, b]) page.leave();
		await settle();
	});
});

describe('what the voice service logs', () => {
	it('says how many and how long, and never who or where', async () => {
		lines = [];
		const voice = service();
		const pages = [0, 3, 8].map((member) => new Page(voice, member));
		const tokens: string[] = [];
		for (const page of pages) {
			const token = page.token();
			tokens.push(token);
			await page.hello(token);
			await page.joinGroup();
			const send = await page.ok('transport.create', { direction: 'send' });
			await page.ok('produce', {
				transport: send.transport,
				rtpParameters: OPUS(5000 + page.identity.member) as never
			});
		}
		const refused = new Page(voice, 5);
		const genuine = refused.token();
		const forged = genuine.slice(0, -1) + (genuine.endsWith('0') ? '1' : '0');
		tokens.push(forged);
		await refused.hello(forged);
		clock += 125;
		for (const page of pages) page.leave();
		await settle();

		const log = lines.join('\n');
		expect(lines).toContain('room 1 opened on worker 0');
		expect(lines).toContain('room 1: someone joined (3 in voice)');
		expect(lines).toContain('room 1 closed after 125 s, at most 3 in voice');
		const secrets = [
			ROOM,
			...[0, 3, 5, 8].flatMap((member) => [guestId(member), publicRef(guestId(member))]),
			...tokens,
			...tokens.map((token) => token.split('.')[5]),
			...pages.map((page) => page.welcome!.peer),
			'127.0.0.1',
			'::1'
		];
		for (const secret of secrets) expect(log).not.toContain(secret);
	});
});
