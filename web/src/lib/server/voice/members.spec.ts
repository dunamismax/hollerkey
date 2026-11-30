import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MAX_PEOPLE } from '../../voice/signalling.ts';
import { MAX_MEMBERS_BYTES, readMembers, signMembers, type MemberList } from './members.ts';
import { voiceKey } from './tokens.ts';

const key = voiceKey(new TextEncoder().encode('member list tests'));
const now = 1_800_000_000_000;
const list: MemberList = {
	room: 'Rm1x-2_yZ0aQ',
	at: now,
	members: [
		{ member: 0, publicRef: '0123456789abcdef' },
		{ member: 4, publicRef: 'fedcba9876543210' }
	],
	blocks: [['0123456789abcdef', 'fedcba9876543210']],
	silenced: []
};
const ref = (n: number) => n.toString(16).padStart(16, '0');

function signed(body: string, at = now) {
	const headers = signMembers(key, body, at);
	return [headers['x-voice-time'], headers['x-voice-signature']] as const;
}

describe('member lists', () => {
	it('arrive as the room server signed them', () => {
		const body = JSON.stringify(list);
		expect(readMembers(key, body, ...signed(body), now + 5_000)).toEqual(list);
	});

	it('are signed under their own prefix, so no other value the voice key signs passes as one', () => {
		const body = JSON.stringify(list);
		const [time] = signed(body);
		const plain = createHmac('sha256', key).update(`${time}:${body}`).digest('hex');
		expect(readMembers(key, body, time, plain, now)).toBeNull();
	});

	it('are refused when changed, signed with another key, or old', () => {
		const body = JSON.stringify(list);
		const [time, signature] = signed(body);
		const changed = JSON.stringify({
			...list,
			members: [...list.members, { member: 7, publicRef: 'aaaaaaaaaaaaaaaa' }]
		});
		expect(readMembers(key, changed, time, signature, now)).toBeNull();
		expect(readMembers(voiceKey(new Uint8Array(4)), body, time, signature, now)).toBeNull();
		expect(readMembers(key, body, String(now + 1), signature, now)).toBeNull();
		expect(readMembers(key, body, time, signature, now + 31_000)).toBeNull();
		expect(readMembers(key, body, undefined, signature, now)).toBeNull();
		expect(readMembers(key, body, time, undefined, now)).toBeNull();
	});

	it('carry who may not speak, and until when', () => {
		const silenced: MemberList = { ...list, silenced: [['fedcba9876543210', now + 3_600_000]] };
		const body = JSON.stringify(silenced);
		expect(readMembers(key, body, ...signed(body), now)).toEqual(silenced);
		for (const value of [
			{ ...list, silenced: [['g_not-a-public-ref', now]] },
			{ ...list, silenced: [['fedcba9876543210', 1.5]] },
			{ ...list, silenced: [['fedcba9876543210']] },
			{ ...list, silenced: 'fedcba9876543210' },
			{ ...list, silenced: undefined }
		]) {
			const refused = JSON.stringify(value);
			expect(readMembers(key, refused, ...signed(refused), now)).toBeNull();
		}
	});

	it('hold a full room of fifty, every pair blocked and everyone silenced', () => {
		const members = Array.from({ length: MAX_PEOPLE }, (_, member) => ({
			member,
			publicRef: ref(member)
		}));
		const blocks: [string, string][] = [];
		for (let a = 0; a < MAX_PEOPLE; a += 1) {
			for (let b = a + 1; b < MAX_PEOPLE; b += 1) blocks.push([ref(a), ref(b)]);
		}
		const full: MemberList = {
			room: list.room,
			at: now,
			members,
			blocks,
			silenced: members.map(({ publicRef }) => [publicRef, now + 1] as [string, number])
		};
		const body = JSON.stringify(full);
		expect(body.length).toBeLessThan(MAX_MEMBERS_BYTES);
		expect(readMembers(key, body, ...signed(body), now)).toEqual(full);
	});

	it('are refused when they are not a list of members', () => {
		for (const value of [
			{ ...list, room: 'a.b' },
			{ ...list, at: 1.5 },
			{ ...list, members: [{ member: 0, publicRef: 'g_not-a-public-ref' }] },
			{ ...list, members: [{ member: 1000, publicRef: '0123456789abcdef' }] },
			{ ...list, members: [{ member: -1, publicRef: '0123456789abcdef' }] },
			{
				...list,
				members: Array.from({ length: MAX_PEOPLE + 1 }, (_, member) => ({
					member,
					publicRef: ref(member)
				}))
			},
			{ ...list, blocks: [['0123456789abcdef']] },
			[list]
		]) {
			const body = JSON.stringify(value);
			expect(readMembers(key, body, ...signed(body), now)).toBeNull();
		}
		expect(readMembers(key, 'not json', ...signed('not json'), now)).toBeNull();
	});
});
