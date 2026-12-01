// The iPhone and iPad app's talk-key fixture (P4.3a): scripts of presses, lifts
// and room messages played through the page's TalkKey (talk-key.ts), with
// everything it did after each step, for HollerKeyKit's `TalkKey` to do the
// same, in the same order (TalkKeyParityTests.swift).
//
// This test fails while the committed fixture is stale. `pnpm ios:fixtures`
// writes it again. A change to either side lands in both in the same commit.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type * as p from '../protocol-v1.ts';
import { TalkKey } from './talk-key.ts';

const FIXTURE = new URL('../../../../ios/HollerKeyKit/Fixtures/talk-key.json', import.meta.url);

const ROOM = 'r_AAAAAAAAAAAAAAAA';
const OTHER = 'r_BBBBBBBBBBBBBBBB';

type Step = { do: 'press' | 'lift' | 'reset' } | { hear: p.ServerMessage };

const single = (holder: number | null = null, seconds = 60): p.FloorState => ({
	control: 'single',
	seconds,
	holder,
	left_ms: holder === null ? null : seconds * 1000
});
const open: p.FloorState = { control: 'open', seconds: 60, holder: null, left_ms: null };

function room(floor: p.FloorState | null, members = [0, 1], id = ROOM): p.ServerMessage {
	const names = ['Echo Heron 42', 'Night Owl 7', 'Relay Fox 3'];
	return {
		type: 'room',
		room: {
			id,
			name: 'Channel Kilo 27',
			mode: 'walkie_talkie',
			persistent: false,
			direct: false,
			status: 'open',
			capacity: 50,
			expires_at: null,
			host: 0,
			floor,
			members: members.map((member) => ({
				member,
				ref: member === 1 ? 'me' : `them${member}`,
				callsign: names[member] ?? 'Someone'
			})),
			locked: false,
			lobby: false,
			hands: [],
			waiting: []
		}
	};
}

const press: Step = { do: 'press' };
const lift: Step = { do: 'lift' };
const hear = (message: p.ServerMessage): Step => ({ hear: message });
const state = (floor: p.FloorState, id = ROOM): Step =>
	hear({ type: 'floor.state', room: id, floor });
const granted = (id = ROOM): Step => hear({ type: 'floor.granted', room: id, left_ms: 60_000 });
const busy = (holder = 0, id = ROOM): Step => hear({ type: 'floor.busy', room: id, holder });
const revoked = (reason: p.FloorRevokedReason, id = ROOM): Step =>
	hear({ type: 'floor.revoked', room: id, reason });

const SCRIPTS: { name: string; steps: Step[] }[] = [
	{
		name: 'a grant keys up, letting go releases and sounds the Roger Beep',
		steps: [hear(room(single())), press, granted(), state(single(1)), lift, state(single())]
	},
	{
		name: 'busy: the key is dead until let go, and nothing is released',
		steps: [hear(room(single(0))), press, busy(), state(single(0)), lift, press, busy(), lift]
	},
	{
		name: 'the timer runs out: sending stops at once, the busy tone sounds',
		steps: [
			hear(room(single())),
			press,
			granted(),
			state(single(1)),
			revoked('timeout'),
			state(single()),
			lift
		]
	},
	{
		name: 'the host breaks in',
		steps: [
			hear(room(single())),
			press,
			granted(),
			revoked('break_in'),
			state(single(0)),
			lift,
			state(single())
		]
	},
	{
		name: 'let go before the answer: the claim is released, a late grant keys nothing',
		steps: [hear(room(single())), press, lift, granted(), state(single(1)), state(single())]
	},
	{
		name: 'the floor goes to someone else under a grant',
		steps: [hear(room(single())), press, granted(), state(single(2)), lift]
	},
	{
		name: 'Open PTT keys up at once',
		steps: [hear(room(open)), press, lift, press, state(open), lift]
	},
	{
		name: 'the policy changes under a held key',
		steps: [
			hear(room(open)),
			press,
			state(single(0)),
			lift,
			state(single()),
			press,
			granted(),
			state(open),
			lift
		]
	},
	{
		name: 'someone else on the air, then gone',
		steps: [hear(room(single())), state(single(0)), state(single()), state(single(2, 30))]
	},
	{
		name: 'another room is not this one',
		steps: [
			hear(room(single())),
			hear(room(single(0), [0, 1], OTHER)),
			press,
			granted(OTHER),
			busy(0, OTHER),
			revoked('timeout', OTHER),
			state(single(0), OTHER),
			granted(),
			lift
		]
	},
	{
		name: 'leaving resets the key',
		steps: [
			hear(room(single())),
			press,
			granted(),
			hear({ type: 'left', room: ROOM, reason: 'left' }),
			lift,
			press
		]
	},
	{
		name: 'a key pressed twice claims once',
		steps: [hear(room(single())), press, press, granted(), lift, lift]
	},
	{
		name: 'not yet a member: a press waits, a grant keys nothing',
		steps: [hear(room(single(), [0, 2])), press, granted(), hear(room(single(), [0, 1, 2])), lift]
	},
	{
		name: 'the room is lost with the key down',
		steps: [hear(room(single())), press, granted(), { do: 'reset' }, lift, press, granted()]
	},
	{
		name: 'a revoke with the key up sounds the busy tone and changes nothing else',
		steps: [hear(room(single())), revoked('timeout')]
	}
];

export function talkKey() {
	return {
		note: 'Written by pnpm ios:fixtures (web/src/lib/room/ios-talk-key.spec.ts). Never edit by hand.',
		room: ROOM,
		ref: 'me',
		scripts: SCRIPTS.map(({ name, steps }) => {
			let did: string[] = [];
			const key = new TalkKey({
				room: ROOM,
				ref: 'me',
				send: (message) => did.push(`send ${message.type}`),
				sending: (on) => did.push(`sending ${on}`),
				cue: (cue) => did.push(`cue ${cue}`),
				onchange: (state) => did.push(`state ${state}`)
			});
			return {
				name,
				steps: steps.map((step) => {
					did = [];
					if ('do' in step) {
						if (step.do === 'press') key.press();
						else if (step.do === 'lift') key.lift();
						else key.reset();
					} else key.heard(step.hear);
					return {
						...step,
						did,
						state: key.state,
						transmitting: key.transmitting,
						holder: key.floor?.holder ?? null
					};
				})
			};
		})
	};
}

it('talk-key.json is what the page’s talk key does', () => {
	const text = JSON.stringify(talkKey(), null, '\t') + '\n';
	if (process.env.IOS_FIXTURES === 'write') writeFileSync(FIXTURE, text);
	expect(
		readFileSync(FIXTURE, 'utf8') === text,
		'talk-key.json is stale: run pnpm ios:fixtures'
	).toBe(true);
});
