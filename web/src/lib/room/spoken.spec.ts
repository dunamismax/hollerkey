import { describe, expect, it } from 'vitest';
import type * as p from '#lib/protocol-v1.ts';
import { SPEAKER_QUIET_MS, Speakers, spokenEvents } from './spoken.ts';

const member = (n: number, callsign: string): p.RoomMember => ({
	member: n,
	ref: `ref-${n}`,
	callsign
});

const room = (over: Partial<p.RoomState> = {}): p.RoomState => ({
	id: 'room-1',
	name: 'Channel Kilo 27',
	mode: 'walkie_talkie',
	persistent: false,
	direct: false,
	status: 'open',
	capacity: 50,
	expires_at: null,
	host: 1,
	floor: { control: 'single', seconds: 60, holder: null, left_ms: null },
	members: [member(1, 'Kilo'), member(2, 'Lima')],
	locked: false,
	lobby: false,
	hands: [],
	waiting: [],
	...over
});

const ME = 'ref-1';

describe('spokenEvents (P3.5)', () => {
	it('says nothing of the room as it first arrives, or of another room', () => {
		expect(spokenEvents(null, room(), ME)).toEqual([]);
		expect(spokenEvents(room({ id: 'other' }), room({ members: [] }), ME)).toEqual([]);
	});

	it('says who joined and who left, never this guest', () => {
		const before = room();
		const after = room({ members: [member(1, 'Kilo'), member(3, 'Mike')] });
		expect(spokenEvents(before, after, ME)).toEqual(['Mike joined.', 'Lima left.']);
		expect(spokenEvents(room({ members: [member(2, 'Lima')] }), before, ME)).toEqual([]);
	});

	it('says who has the air, and when the channel is clear', () => {
		const floor = (holder: number | null): p.FloorState => ({
			control: 'single',
			seconds: 60,
			holder,
			left_ms: holder === null ? null : 60_000
		});
		const free = room();
		const lima = room({ floor: floor(2) });
		const mine = room({ floor: floor(1) });
		expect(spokenEvents(free, lima, ME)).toEqual(['Lima is on the air.']);
		expect(spokenEvents(lima, free, ME)).toEqual(['The channel is clear.']);
		expect(spokenEvents(free, mine, ME)).toEqual(['You are on the air.']);
		expect(spokenEvents(mine, lima, ME)).toEqual(['Lima is on the air.']);
	});

	it('says hands, the host, the lock and the mode', () => {
		const before = room();
		expect(spokenEvents(before, room({ hands: [2, 1] }), ME)).toEqual([
			'Lima raised a hand.',
			'Your hand is raised.'
		]);
		expect(spokenEvents(room({ hands: [1, 2] }), before, ME)).toEqual(['Your hand is lowered.']);
		expect(spokenEvents(before, room({ host: 2 }), ME)).toEqual(['Lima is the host now.']);
		expect(spokenEvents(room({ host: 2 }), before, ME)).toEqual(['You are the host now.']);
		expect(spokenEvents(before, room({ locked: true }), ME)).toEqual(['The room is locked.']);
		expect(spokenEvents(room({ locked: true }), before, ME)).toEqual(['The room is open again.']);
		expect(spokenEvents(before, room({ mode: 'meeting', floor: null }), ME)).toEqual([
			'The room is a Group Meeting now.'
		]);
		expect(spokenEvents(room({ mode: 'call', floor: null }), before, ME)).toEqual([
			'The room is a Walkie-Talkie channel now.'
		]);
	});
});

describe('Speakers (P3.5)', () => {
	const kilo = { ref: 'a', callsign: 'Kilo' };
	const lima = { ref: 'b', callsign: 'Lima' };
	const mike = { ref: 'c', callsign: 'Mike' };

	it('says who began speaking, each at most once in a while', () => {
		const speakers = new Speakers();
		expect(speakers.next([], 0)).toBeNull();
		expect(speakers.next([kilo], 1000)).toBe('Kilo is speaking.');
		expect(speakers.next([kilo], 1200)).toBeNull();
		expect(speakers.next([], 1400)).toBeNull();
		// Kilo again soon after: not said; later: said.
		expect(speakers.next([kilo], 2000)).toBeNull();
		expect(speakers.next([], 3000)).toBeNull();
		expect(speakers.next([kilo], 1000 + SPEAKER_QUIET_MS)).toBe('Kilo is speaking.');
		expect(speakers.next([kilo, lima, mike], 1000 + SPEAKER_QUIET_MS + 10)).toBe(
			'Lima and Mike are speaking.'
		);
	});

	it('forgets everyone out of voice', () => {
		const speakers = new Speakers();
		expect(speakers.next([kilo], 0)).toBe('Kilo is speaking.');
		speakers.reset();
		expect(speakers.next([kilo], 10)).toBe('Kilo is speaking.');
	});
});
