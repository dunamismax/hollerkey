// Voice from the room server's side (P1.4): who in a room may be in its voice,
// the tokens that let them in, and the member lists that tell the voice
// service whenever that changes (src/lib/server/voice/members.ts).
//
// The room server (P2.1) calls `update` with a room's members each time they
// change: someone joins or leaves, is kicked, blocks someone, or is silenced or
// let speak again. The voice service takes out at once whoever is no longer on
// the list, which starts a new epoch of the group. A list counts as sent only
// once the voice service has answered 204: until then it is sent again, one
// second later, then twice as long each time up to thirty seconds, until it
// arrives or a newer list for the room replaces it. So a restart of the voice
// service never drops a departure, a kick or a block.
//
// Nothing here logs a room, a guest or a reference: only that a list was late.
import type * as p from '../../protocol-v1.ts';
import { publicRef } from './auth.ts';
import { HttpError } from './errors.ts';
import { MEMBERS_PATH, signMembers, type MemberList } from '../voice/members.ts';
import { issueToken, voiceKey } from '../voice/tokens.ts';
import { VOICE_PATH } from '../../voice/signalling.ts';

export interface Log {
	info(line: string): void;
	warn(line: string): void;
}

export const consoleLog: Log = {
	info: (line) => console.log(line),
	warn: (line) => console.warn(line)
};

export interface VoiceLink {
	// Resolves once the voice service has taken the list, and rejects when it
	// did not (Voice sends it again).
	send(list: MemberList): Promise<void>;
}

// The voice service on loopback: a list has arrived only when it answers 204.
export function httpVoiceLink(base: string, key: Uint8Array): VoiceLink {
	const url = new URL(MEMBERS_PATH, base);
	return {
		async send(list) {
			const body = JSON.stringify(list);
			let response: Response;
			try {
				response = await fetch(url, {
					method: 'POST',
					headers: { 'content-type': 'application/json', ...signMembers(key, body, Date.now()) },
					body,
					signal: AbortSignal.timeout(2000)
				});
			} catch (error) {
				throw new Error(`could not reach the voice service: ${(error as Error).name}`, {
					cause: error
				});
			}
			if (response.status !== 204) {
				throw new Error(`the voice service refused a member list: ${response.status}`);
			}
		}
	};
}

// How long to wait before sending a list that did not arrive again: one
// second, then twice as long each time, at most thirty.
export const RETRY_FIRST_MS = 1000;
export const RETRY_MOST_MS = 30_000;

// Someone in a room's voice: their member number in the room and their guest id,
// which never leaves this server (lists and tokens carry `publicRef`).
export type VoicePerson = { member: number; guestId: string };

export type VoiceOptions = {
	// The site's session secret: tokens and lists are signed under the voice key derived from it.
	secret: Uint8Array;
	link: VoiceLink;
	// The guests a guest has blocked or been blocked by (Phase 2's safety records).
	blocksOf?: (guestId: string) => Promise<Set<string>>;
	// Until when a guest may not speak in a room, in seconds since the epoch, or
	// null when they may (Phase 2's moderation).
	silencedUntil?: (room: string, guestId: string) => Promise<number | null>;
	// Seconds since the epoch, for tokens; milliseconds order the lists.
	now: () => number;
	log: Log;
	// The waits before a list that did not arrive is sent again (for tests).
	retry?: { firstMs: number; mostMs: number };
};

// What `token` answers: the signed token, the member number it names, and
// the path of the voice service on the site's own origin (protocol-v1.ts).
export type VoiceGrantResponse = p.VoiceGrantResponse;

// One list on its way to the voice service, made afresh for each try.
type Outgoing = { make: () => Promise<MemberList> };

export class Voice {
	#key: Buffer;
	#link: VoiceLink;
	#blocksOf: (guestId: string) => Promise<Set<string>>;
	#silencedUntil: (room: string, guestId: string) => Promise<number | null>;
	#now: () => number;
	#log: Log;
	#retry: { firstMs: number; mostMs: number };
	// The people each room's latest list names.
	#people = new Map<string, VoicePerson[]>();
	// Each room's newest list, and what wakes a list that is waiting to be tried again.
	#latest = new Map<string, Outgoing>();
	#wakes = new Map<string, () => void>();
	// Each room's lists go out one at a time, in the order they were made.
	#queues = new Map<string, Promise<void>>();
	#at = 0;
	#stopped = false;

	constructor({ secret, link, blocksOf, silencedUntil, now, log, retry }: VoiceOptions) {
		this.#key = voiceKey(secret);
		this.#link = link;
		this.#blocksOf = blocksOf ?? (async () => new Set());
		this.#silencedUntil = silencedUntil ?? (async () => null);
		this.#now = now;
		this.#log = log;
		this.#retry = retry ?? { firstMs: RETRY_FIRST_MS, mostMs: RETRY_MOST_MS };
	}

	// A room's people changed, or a block or a silence among them did: the
	// voice service hears the new list. Resolves after the first try, whatever
	// came of it, so nothing waits on a voice service that is away.
	update(room: string, people: VoicePerson[]): Promise<void> {
		if (people.length === 0) return this.closed(room);
		this.#people.set(room, [...people]);
		return this.#send(room, () => this.#list(room, people));
	}

	// The room emptied or closed: nobody is in its voice any more.
	closed(room: string): Promise<void> {
		if (!this.#people.has(room)) return Promise.resolve();
		this.#people.delete(room);
		return this.#send(room, () => this.#list(room, []));
	}

	// Resolves once every list made so far has arrived or been replaced (for tests).
	async settled(): Promise<void> {
		while (this.#queues.size) await Promise.all([...this.#queues.values()]);
	}

	// The server is stopping: nothing is tried again.
	stop(): void {
		this.#stopped = true;
		for (const wake of [...this.#wakes.values()]) wake();
	}

	// A token for a member of the room's voice: the voice service admits it
	// once, within a minute. The room's list goes again first, so a voice
	// service that has just started knows the room's people before the token
	// reaches it.
	async token(room: string, guestId: string): Promise<VoiceGrantResponse> {
		const people = this.#people.get(room) ?? [];
		const person = people.find((one) => one.guestId === guestId);
		if (!person) throw new HttpError(403, 'Only members of the room can join its voice.');
		await this.#send(room, () => this.#list(room, people));
		const grant = { room, member: person.member, publicRef: publicRef(guestId) };
		return {
			room,
			member: person.member,
			token: issueToken(this.#key, grant, this.#now()),
			url: VOICE_PATH
		};
	}

	// Queue a room's list. The promise resolves after its first try, whatever
	// came of it; the tries after that go on in the room's queue.
	#send(room: string, make: () => Promise<MemberList>): Promise<void> {
		const outgoing: Outgoing = { make };
		this.#latest.set(room, outgoing);
		// A list waiting to be tried again gives way to this one.
		this.#wakes.get(room)?.();
		let tried!: () => void;
		const first = new Promise<void>((resolve) => (tried = resolve));
		const before = this.#queues.get(room) ?? Promise.resolve();
		const queued = before
			.then(() => this.#deliver(room, outgoing, tried))
			.catch((error: unknown) => {
				this.#log.warn(`A voice member list failed: ${(error as Error).name}`);
			})
			.finally(tried);
		this.#queues.set(room, queued);
		void queued.then(() => {
			if (this.#queues.get(room) === queued) this.#queues.delete(room);
			if (this.#latest.get(room) === outgoing) this.#latest.delete(room);
		});
		return first;
	}

	// Send a list until the voice service takes it, a newer list for the room
	// replaces it, or the server stops.
	async #deliver(room: string, outgoing: Outgoing, tried: () => void): Promise<void> {
		let wait = this.#retry.firstMs;
		for (let tries = 1; ; tries += 1) {
			if (this.#latest.get(room) !== outgoing) return;
			try {
				await this.#link.send(await outgoing.make());
				if (tries > 1) this.#log.info(`A voice member list arrived after ${tries} tries.`);
				return;
			} catch (error) {
				if (tries === 1) {
					this.#log.warn(
						`A voice member list did not arrive; trying again: ${(error as Error).message}`
					);
				}
			}
			tried();
			if (this.#stopped || this.#latest.get(room) !== outgoing) return;
			await this.#pause(room, wait);
			if (this.#stopped || this.#latest.get(room) !== outgoing) return;
			wait = Math.min(wait * 2, this.#retry.mostMs);
		}
	}

	// Wait `ms`, or less if a newer list comes or the server stops.
	#pause(room: string, ms: number): Promise<void> {
		if (this.#stopped) return Promise.resolve();
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				if (this.#wakes.get(room) === done) this.#wakes.delete(room);
				resolve();
			};
			const timer = setTimeout(done, ms);
			timer.unref?.();
			this.#wakes.set(room, done);
		});
	}

	async #list(room: string, people: VoicePerson[]): Promise<MemberList> {
		const blocks: [string, string][] = [];
		for (const [at, one] of people.entries()) {
			const theirs = await this.#blocksOf(one.guestId);
			for (const other of people.slice(at + 1)) {
				if (theirs.has(other.guestId)) {
					blocks.push([publicRef(one.guestId), publicRef(other.guestId)]);
				}
			}
		}
		// Whoever may not speak, and until when: the voice service refuses their
		// audio until then by itself, so the end needs no list of its own.
		const silenced: [string, number][] = [];
		for (const one of people) {
			const until = await this.#silencedUntil(room, one.guestId);
			if (until !== null) silenced.push([publicRef(one.guestId), Math.ceil(until * 1000)]);
		}
		// Lists are ordered by when they were made, never twice at the same instant.
		this.#at = Math.max(this.#at + 1, Math.floor(this.#now() * 1000));
		return {
			room,
			at: this.#at,
			members: people.map(({ member, guestId }) => ({ member, publicRef: publicRef(guestId) })),
			blocks,
			silenced
		};
	}
}
