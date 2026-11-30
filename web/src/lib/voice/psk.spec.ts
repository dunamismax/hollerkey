// The Room Secret (P1.3): the `#k=` link secret and the spoken passphrase
// (psk.ts), and the room's MLS group with the External PSK they make
// (group.ts). With the secret, people join and leave as they do in any room;
// without it, nobody can start an epoch the members will apply, so nobody
// holds its keys or its safety code. The voice service is the one without it
// that matters, and nothing it is sent carries the secret.
import { describe, expect, it } from 'vitest';
import { Delivery, type Outcome } from './delivery.ts';
import { Member, decodePublicMessage, type Identity } from './group.ts';
import {
	FRAGMENT_NEW_BYTES,
	PASSPHRASE_MIN_CHARS,
	PASSPHRASE_WORDS,
	PSK_BYTES,
	PSK_ID_PREFIX,
	fragmentOf,
	fromBase64Url,
	newLinkSecret,
	newPassphrase,
	normalizePassphrase,
	pskFromLink,
	pskFromPassphrase,
	readFragment,
	toBase64Url,
	type RoomPsk
} from './psk.ts';
import { KeyStore, importBaseKey } from './sframe.ts';
import { voiceCode } from './voice-code.ts';
import words from './voice-words.json' with { type: 'json' };

const text = new TextEncoder();
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const who = (member: number): Identity => ({ publicRef: `guest-${member}`, member });
const ROOM = 'room-7Hq';

describe('the link secret in #k=', () => {
	it('is read from the fragment, beside anything else in it', () => {
		const secret = newLinkSecret();
		expect(secret).toHaveLength(FRAGMENT_NEW_BYTES);
		const fragment = fragmentOf(secret);
		expect(fragment).toMatch(/^#k=[A-Za-z0-9_-]{22}$/u);
		for (const hash of [fragment, fragment.slice(1), `#a=1&${fragment.slice(1)}&b=2`]) {
			const read = readFragment(hash);
			expect(read.kind, hash).toBe('secret');
			if (read.kind === 'secret') expect(hex(read.secret)).toBe(hex(secret));
		}
		expect(readFragment('')).toEqual({ kind: 'none' });
		expect(readFragment('#')).toEqual({ kind: 'none' });
		expect(readFragment('#key=abc&x=k=1')).toEqual({ kind: 'none' });
	});

	it('is refused when short of 128 bits, too long, not base64url, or written twice', () => {
		const of = (bytes: number) => toBase64Url(new Uint8Array(bytes).fill(7));
		expect(readFragment(`#k=${of(16)}`).kind).toBe('secret');
		expect(readFragment(`#k=${of(64)}`).kind).toBe('secret');
		for (const hash of [
			'#k=',
			`#k=${of(15)}`,
			`#k=${of(65)}`,
			`#k=${of(16)}=`,
			`#k=${of(16).replace('B', '+')}`,
			`#k=${of(16).slice(0, -1)}/`,
			`#k=${of(16)}&k=${of(16)}`
		]) {
			expect(readFragment(hash), hash).toEqual({ kind: 'invalid' });
		}
	});

	it('has one spelling a value', () => {
		const bytes = new Uint8Array([1, 2, 3, 250, 251, 252, 253]);
		expect(hex(fromBase64Url(toBase64Url(bytes))!)).toBe(hex(bytes));
		// "AQ" is one byte; "AR" names the same byte with stray bits set.
		expect(fromBase64Url('AQ')).toEqual(new Uint8Array([1]));
		expect(fromBase64Url('AR')).toBeNull();
		expect(fromBase64Url('A')).toBeNull();
	});

	it('makes the PSKs the voice checks pin on every engine', async () => {
		// voice/check/sframe.check.ts expects these same bytes from each browser's WebCrypto.
		const link = await pskFromLink('check-room', new Uint8Array(16).fill(7));
		expect(hex(link.secret)).toBe(
			'e53b182a460eb98cbf0089a5917d4da2abb725a6f097fa99e64a6c1d18975817'
		);
		const spoken = await pskFromPassphrase('check-room', 'Velvet harbor, quiet lantern');
		expect(hex(spoken.secret)).toBe(
			'30a08bd0eef325bfdb60108fa38ac479ad84f089b85cc9d38bf35f2cfc880bd6'
		);
	});

	it('makes a PSK bound to its room', async () => {
		const secret = newLinkSecret();
		const psk = await pskFromLink(ROOM, secret);
		expect(new TextDecoder().decode(psk.id)).toBe(PSK_ID_PREFIX + ROOM);
		expect(psk.secret).toHaveLength(PSK_BYTES);
		expect(hex((await pskFromLink(ROOM, secret)).secret)).toBe(hex(psk.secret));
		expect(hex((await pskFromLink('room-other', secret)).secret)).not.toBe(hex(psk.secret));
		expect(hex((await pskFromLink(ROOM, newLinkSecret())).secret)).not.toBe(hex(psk.secret));
		// The PSK is derived, never the link secret itself.
		expect(hex(psk.secret)).not.toContain(hex(secret));
		await expect(pskFromLink(ROOM, new Uint8Array(15))).rejects.toThrow();
		await expect(pskFromLink('', secret)).rejects.toThrow();
		await expect(pskFromLink('a room', secret)).rejects.toThrow();
	});
});

describe('a spoken passphrase', () => {
	it('is the same however it is typed', () => {
		expect(normalizePassphrase('  Correct horse,  BATTERY staple! ')).toBe(
			'correct horse battery staple'
		);
		// Unicode compatibility forms fold together.
		expect(normalizePassphrase('ｃａｆé ﬁsh')).toBe(normalizePassphrase('café fish'));
	});

	it('is made of six words of the safety code’s list when HollerKey makes one', () => {
		const seen = new Set<string>();
		for (let n = 0; n < 20; n++) {
			const phrase = newPassphrase();
			const parts = phrase.split(' ');
			expect(parts).toHaveLength(PASSPHRASE_WORDS);
			for (const part of parts) expect(words).toContain(part);
			expect(normalizePassphrase(phrase)).toBe(phrase);
			expect(phrase.length).toBeGreaterThanOrEqual(PASSPHRASE_MIN_CHARS);
			seen.add(phrase);
		}
		expect(seen.size).toBe(20);
	});

	it('stretches to one PSK for every spelling, another for another phrase or room', async () => {
		const phrase = 'Velvet harbor, quiet lantern';
		const psk = await pskFromPassphrase(ROOM, phrase);
		expect(new TextDecoder().decode(psk.id)).toBe(PSK_ID_PREFIX + ROOM);
		expect(psk.secret).toHaveLength(PSK_BYTES);
		expect(hex((await pskFromPassphrase(ROOM, 'velvet HARBOR quiet lantern')).secret)).toBe(
			hex(psk.secret)
		);
		expect(hex((await pskFromPassphrase(ROOM, 'velvet harbor quiet lanterns')).secret)).not.toBe(
			hex(psk.secret)
		);
		expect(hex((await pskFromPassphrase('room-other', phrase)).secret)).not.toBe(hex(psk.secret));
		await expect(pskFromPassphrase(ROOM, 'too short!')).rejects.toThrow(/too short/u);
	});
});

// One page in a locked room: who it is, the PSK it holds, its member.
type Client = { identity: Identity; psk: RoomPsk | null; member: Member };

// A locked room's voice, as group.spec.ts drives an open one: the service's
// delivery rules and the pages connected to it. `sent` keeps every byte the
// service was given, to show the secret is in none of it.
class LockedRoom {
	delivery!: Delivery;
	clients: Client[] = [];
	sent: Uint8Array[] = [];

	static async open(): Promise<LockedRoom> {
		const room = new LockedRoom();
		room.delivery = await Delivery.create(text.encode(ROOM));
		return room;
	}

	async accepted(outcome: Outcome, commit: Uint8Array, author: Client): Promise<void> {
		if (!outcome.accepted) throw new Error(`refused: ${outcome.refusal}`);
		for (const client of this.clients) {
			if (client !== author) expect((await client.member.receive(commit)).kind).toBe('commit');
		}
		for (const proposal of outcome.proposals) {
			for (const client of this.clients) await client.member.receive(proposal);
		}
	}

	async join(identity: Identity, psk: RoomPsk | null): Promise<Client> {
		const groupInfo = this.delivery.groupInfo;
		if (!groupInfo) {
			const made = await Member.create(
				identity,
				this.delivery.groupId,
				this.delivery.servicePublicKey,
				psk
			);
			this.sent.push(made.groupInfo);
			const outcome = await this.delivery.open(made.groupInfo, identity);
			expect(outcome.accepted).toBe(true);
			const client = { identity, psk, member: made.member };
			this.clients.push(client);
			return client;
		}
		const candidate = await Member.join(identity, groupInfo, this.delivery.servicePublicKey, psk);
		this.sent.push(candidate.commit, candidate.groupInfo);
		const outcome = await this.delivery.submit(candidate.commit, candidate.groupInfo, identity);
		const client = { identity, psk, member: candidate.member };
		this.clients.push(client);
		await this.accepted(outcome, candidate.commit, client);
		return client;
	}

	async leave(client: Client): Promise<void> {
		this.clients = this.clients.filter((one) => one !== client);
		const proposal = await this.delivery.remove(client.member.leaf);
		if (proposal) for (const one of this.clients) await one.member.receive(proposal);
		const author = this.clients.find((one) => one.member.commitRank() === 0)!;
		const candidate = await author.member.commit();
		this.sent.push(candidate.commit, candidate.groupInfo);
		const outcome = await this.delivery.submit(
			candidate.commit,
			candidate.groupInfo,
			author.identity
		);
		author.member = candidate.member;
		await this.accepted(outcome, candidate.commit, author);
	}

	async expectAgreement(): Promise<void> {
		const first = this.clients[0].member;
		for (const { member } of this.clients) {
			expect(member.locked).toBe(true);
			expect(member.epoch).toBe(this.delivery.epoch);
			expect(hex(await member.baseKey())).toBe(hex(await first.baseKey()));
			expect(hex(member.authenticator)).toBe(hex(first.authenticator));
		}
	}
}

// The PreSharedKey proposals a commit carries, by value.
function psksIn(commit: Uint8Array) {
	const content = decodePublicMessage(commit).content;
	if (content.contentType !== 'commit') throw new Error('not a commit');
	return content.commit.proposals.flatMap((one) =>
		one.proposalOrRefType === 'proposal' && one.proposal.proposalType === 'psk'
			? [one.proposal.psk.preSharedKeyId]
			: []
	);
}

// Someone with the GroupInfo the service holds (the service itself, say)
// joins with the PSK they have: none, or a guess.
async function intruder(room: LockedRoom, psk: RoomPsk | null) {
	return Member.join(who(40), room.delivery.groupInfo!, room.delivery.servicePublicKey, psk);
}

// A frame one member seals and another opens, or not.
async function sealedBy(member: Member, words: string): Promise<Uint8Array> {
	const store = new KeyStore();
	store.add(member.epoch, await importBaseKey((await member.baseKey()) as Uint8Array<ArrayBuffer>));
	store.sendAs(member.leaf, member.epoch);
	return (await store.seal(text.encode(words)))!;
}

async function opens(member: Member, frame: Uint8Array): Promise<string> {
	const store = new KeyStore();
	store.add(member.epoch, await importBaseKey((await member.baseKey()) as Uint8Array<ArrayBuffer>));
	const opened = await store.open(frame);
	return opened.ok ? new TextDecoder().decode(opened.data) : opened.refusal;
}

describe('a room locked with a Room Secret', () => {
	it('lets everyone with the secret join and leave, every commit carrying it', async () => {
		const link = newLinkSecret();
		const psk = () => pskFromLink(ROOM, link);
		const room = await LockedRoom.open();
		await room.join(who(0), await psk());
		const nonces = new Set<string>();
		for (let n = 1; n < 5; n++) {
			await room.join(who(n), await psk());
			await room.expectAgreement();
		}
		await room.leave(room.clients[2]);
		await room.expectAgreement();
		expect(room.delivery.epoch).toBe(5n);
		// Every commit the service passed on names the room's PSK, once, with a fresh nonce.
		for (const bytes of room.sent) {
			let ids;
			try {
				ids = psksIn(bytes);
			} catch {
				continue; // a GroupInfo
			}
			expect(ids).toHaveLength(1);
			const [id] = ids;
			expect(id.psktype).toBe('external');
			if (id.psktype === 'external') {
				expect(new TextDecoder().decode(id.pskId)).toBe(PSK_ID_PREFIX + ROOM);
			}
			expect(id.pskNonce).toHaveLength(PSK_BYTES);
			nonces.add(hex(id.pskNonce));
		}
		expect(nonces.size).toBe(5);
	});

	it('takes a passphrase however each person spells it', async () => {
		const room = await LockedRoom.open();
		await room.join(who(0), await pskFromPassphrase(ROOM, 'Copper kettle, midnight train'));
		await room.join(who(1), await pskFromPassphrase(ROOM, 'copper kettle midnight train'));
		await room.expectAgreement();
	});

	it('refuses a newcomer without the secret, or with a wrong one', async () => {
		const room = await LockedRoom.open();
		const alice = await room.join(who(0), await pskFromLink(ROOM, newLinkSecret()));
		const before = alice.member.epoch;
		for (const guess of [
			null,
			await pskFromLink(ROOM, newLinkSecret()),
			await pskFromPassphrase(ROOM, 'a guess at the passphrase')
		]) {
			const candidate = await intruder(room, guess);
			expect((await alice.member.receive(candidate.commit)).kind).toBe('rejected');
			expect(alice.member.epoch).toBe(before);
		}
	});

	it('keeps the service, or anyone without it, out of every key and safety code', async () => {
		const link = newLinkSecret();
		const room = await LockedRoom.open();
		const alice = await room.join(who(0), await pskFromLink(ROOM, link));
		// From the same GroupInfo, the service tries without the secret while Bob joins with it.
		const intrusion = await intruder(room, await pskFromLink(ROOM, newLinkSecret()));
		const bob = await room.join(who(1), await pskFromLink(ROOM, link));
		await room.expectAgreement();
		expect(intrusion.member.epoch).toBe(bob.member.epoch);

		// Their epochs share a number and nothing else: no frame opens across.
		expect(hex(await intrusion.member.baseKey())).not.toBe(hex(await bob.member.baseKey()));
		const frame = await sealedBy(alice.member, 'only the room hears this');
		expect(await opens(bob.member, frame)).toBe('only the room hears this');
		expect(await opens(intrusion.member, frame)).toBe('tampered');

		// Nor does a safety code match.
		const [ours, theirs] = await Promise.all([
			voiceCode(bob.member.authenticator),
			voiceCode(intrusion.member.authenticator)
		]);
		expect(ours).toEqual(await voiceCode(alice.member.authenticator));
		expect(theirs).not.toEqual(ours);
	});

	it('lets no member commit without the secret, and no open room take one', async () => {
		const link = newLinkSecret();
		const locked = await LockedRoom.open();
		const alice = await locked.join(who(0), await pskFromLink(ROOM, link));
		await locked.join(who(1), await pskFromLink(ROOM, link));
		// Carol joins the same group without the secret, as if she had one the
		// members could not check: she cannot follow it.
		const carol = await intruder(locked, null);
		expect(carol.member.locked).toBe(false);
		expect((await alice.member.receive(carol.commit)).kind).toBe('rejected');

		// An open room's members refuse a commit that carries a PSK.
		const open = await LockedRoom.open();
		const dave = await open.join(who(0), null);
		const candidate = await intruder(open, await pskFromLink(ROOM, link));
		expect((await dave.member.receive(candidate.commit)).kind).toBe('rejected');
		// One for another room's PSK, even with the right secret behind it, too.
		const other = await pskFromLink('room-other', link);
		const elsewhere = await intruder(locked, {
			id: other.id,
			secret: (await pskFromLink(ROOM, link)).secret
		});
		expect((await alice.member.receive(elsewhere.commit)).kind).toBe('rejected');
	});

	it('sends the service nothing that holds the secret, the PSK or the passphrase', async () => {
		const link = newLinkSecret();
		const phrase = 'Orchard lamp, silver tide';
		const room = await LockedRoom.open();
		const byLink = await pskFromLink(ROOM, link);
		await room.join(who(0), byLink);
		await room.join(who(1), byLink);
		await room.leave(room.clients[0]);
		const spoken = await LockedRoom.open();
		const byPhrase = await pskFromPassphrase(ROOM, phrase);
		await spoken.join(who(0), byPhrase);
		await spoken.join(who(1), byPhrase);

		const secrets = [
			link,
			text.encode(toBase64Url(link)),
			byLink.secret,
			byPhrase.secret,
			text.encode(phrase),
			text.encode(normalizePassphrase(phrase))
		].map(hex);
		const sent = [...room.sent, ...spoken.sent];
		expect(sent.length).toBeGreaterThan(6);
		for (const bytes of sent) {
			const all = hex(bytes);
			for (const secret of secrets) expect(all.includes(secret)).toBe(false);
		}
	});
});
