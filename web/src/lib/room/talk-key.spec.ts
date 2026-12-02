// A page's talk key in a Walkie-Talkie channel (P2.3): the microphone sends
// only on a granted floor (or with Open PTT), and the earcons follow.
import { describe, expect, it } from 'vitest';
import type * as p from '../protocol-v1.ts';
import type { Cue } from '../voice/earcons.ts';
import { TalkKey, type TalkState } from './talk-key.ts';

const ROOM = 'r_AAAAAAAAAAAAAAAA';

function roomOf(floor: p.FloorState | null): p.RoomMessage {
	return {
		type: 'room',
		room: {
			id: ROOM,
			name: 'Channel Kilo 27',
			mode: 'walkie_talkie',
			persistent: false,
			direct: false,
			status: 'open',
			capacity: 50,
			expires_at: null,
			host: 0,
			floor,
			members: [
				{ member: 0, ref: 'them', callsign: 'Echo Heron 42' },
				{ member: 1, ref: 'me', callsign: 'Night Owl 7' }
			],
			locked: false,
			lobby: false,
			hands: [],
			waiting: []
		}
	};
}

const single = (holder: number | null = null): p.FloorState => ({
	control: 'single',
	seconds: 60,
	holder,
	left_ms: holder === null ? null : 60_000
});

function key(floor: p.FloorState | null = single()) {
	const sent: string[] = [];
	const sending: boolean[] = [];
	const cues: Cue[] = [];
	const states: TalkState[] = [];
	const talk = new TalkKey({
		room: ROOM,
		ref: 'me',
		send: (message) => sent.push(message.type),
		sending: (on) => sending.push(on),
		cue: (cue) => cues.push(cue),
		onchange: (state) => states.push(state)
	});
	talk.heard(roomOf(floor));
	return { talk, sent, sending, cues, states };
}

describe('a talk key under Single-Speaker Floor Control', () => {
	it('sends nothing until the floor is granted, then keys up; letting go sends the Roger Beep', () => {
		const { talk, sent, sending, cues } = key();
		talk.press();
		expect(sent).toEqual(['floor.claim']);
		expect(talk.state).toBe('waiting');
		expect(sending).toEqual([]);
		talk.heard({ type: 'floor.granted', room: ROOM, left_ms: 60_000 });
		expect(sending).toEqual([true]);
		expect(cues).toEqual(['key']);
		talk.heard({ type: 'floor.state', room: ROOM, floor: single(1) });
		expect(talk.state).toBe('transmitting');
		talk.lift();
		expect(sent).toEqual(['floor.claim', 'floor.release']);
		expect(sending).toEqual([true, false]);
		expect(cues).toEqual(['key', 'roger']);
		talk.heard({ type: 'floor.state', room: ROOM, floor: single() });
		expect(talk.state).toBe('standby');
	});

	it('stays silent on a busy channel, with the busy tone, until the key is pressed again', () => {
		const { talk, sent, sending, cues } = key(single(0));
		expect(talk.state).toBe('receiving');
		talk.press();
		talk.heard({ type: 'floor.busy', room: ROOM, holder: 0 });
		expect(talk.state).toBe('busy');
		expect(cues).toEqual(['busy']);
		// The holder lets go while the key is still down: this press stays dead.
		talk.heard({ type: 'floor.state', room: ROOM, floor: single() });
		expect(talk.state).toBe('busy');
		talk.lift();
		// The floor was never this person's: nothing to release.
		expect(sent).toEqual(['floor.claim']);
		expect(sending).toEqual([]);
		expect(talk.state).toBe('standby');
	});

	it('lets go of a claim answered after the key came up, and never sends for it', () => {
		const { talk, sent, sending, cues } = key();
		talk.press();
		talk.lift();
		talk.heard({ type: 'floor.granted', room: ROOM, left_ms: 60_000 });
		talk.heard({ type: 'floor.state', room: ROOM, floor: single(1) });
		expect(sent).toEqual(['floor.claim', 'floor.release']);
		expect(sending).toEqual([]);
		expect(cues).toEqual([]);
	});

	it('stops at once when the server takes the floor back, or gives it to someone else', () => {
		const { talk, sending, cues } = key();
		talk.press();
		talk.heard({ type: 'floor.granted', room: ROOM, left_ms: 15_000 });
		talk.heard({ type: 'floor.revoked', room: ROOM, reason: 'timeout' });
		expect(sending).toEqual([true, false]);
		expect(cues).toEqual(['key', 'busy']);
		expect(talk.state).toBe('busy');
		talk.lift();
		// No Roger Beep: the transmission ended when the floor was taken back.
		expect(cues).toEqual(['key', 'busy']);

		talk.press();
		talk.heard({ type: 'floor.granted', room: ROOM, left_ms: 60_000 });
		// The host broke in: the floor's state names them before any revoke arrives.
		talk.heard({ type: 'floor.state', room: ROOM, floor: single(0) });
		expect(sending).toEqual([true, false, true, false]);
		expect(talk.state).toBe('busy');
	});

	it('breaks in as host, taking the floor from another speaker and releasing cleanly', () => {
		const { talk, sent, sending, cues } = key(single(0));
		expect(talk.state).toBe('receiving');
		talk.breakIn();
		expect(sent).toEqual(['floor.break_in']);
		expect(talk.state).toBe('waiting');
		talk.heard({ type: 'floor.granted', room: ROOM, left_ms: 60_000 });
		expect(sending).toEqual([true]);
		expect(cues).toEqual(['key']);
		expect(talk.state).toBe('transmitting');
		talk.lift();
		expect(sent).toEqual(['floor.break_in', 'floor.release']);
		expect(sending).toEqual([true, false]);
		expect(cues).toEqual(['key', 'roger']);
	});

	it('stops when the room is left or lost', () => {
		const { talk, sending } = key();
		talk.press();
		talk.heard({ type: 'floor.granted', room: ROOM, left_ms: 60_000 });
		talk.heard({ type: 'left', room: ROOM, reason: 'closed' });
		expect(sending).toEqual([true, false]);
		expect(talk.state).toBe('standby');
		// A message for another room changes nothing.
		talk.heard({ type: 'floor.state', room: 'r_BBBBBBBBBBBBBBBB', floor: single(1) });
		expect(talk.floor).toBeNull();
	});
});

describe('a talk key with Open PTT', () => {
	it('keys up at once, without waiting for an answer', () => {
		const open: p.FloorState = { control: 'open', seconds: 60, holder: null, left_ms: null };
		const { talk, sent, sending, cues } = key(open);
		talk.press();
		expect(sending).toEqual([true]);
		expect(talk.state).toBe('transmitting');
		talk.heard({ type: 'floor.granted', room: ROOM, left_ms: null });
		talk.lift();
		expect(sent).toEqual(['floor.claim', 'floor.release']);
		expect(sending).toEqual([true, false]);
		expect(cues).toEqual(['key', 'roger']);
	});

	it('stops a transmission when the host turns floor control back on', () => {
		const { talk, sending } = key({ control: 'open', seconds: 60, holder: null, left_ms: null });
		talk.press();
		talk.heard({ type: 'floor.granted', room: ROOM, left_ms: null });
		talk.heard({ type: 'floor.state', room: ROOM, floor: single() });
		expect(sending).toEqual([true, false]);
		expect(talk.state).toBe('busy');
	});
});
