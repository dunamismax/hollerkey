// The iPhone and iPad app's display fixture (P4.1): what the console and the
// room screen say (words.ts), evaluated for every value they take, for
// HollerKeyKit's `RoomWords` to match exactly (DisplayParityTests.swift).
//
// This test fails while the committed fixture is stale. `pnpm ios:fixtures`
// writes it again. A change to either side lands in both in the same commit.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type * as p from '../protocol-v1.ts';
import {
	callout,
	CONSOLE_ACTIONS,
	CONTROL_NAMES,
	controlHint,
	hereCount,
	KEEP_NAMES,
	keepHint,
	keyLabel,
	memberBadge,
	MODE_NAMES,
	roomKind,
	type CalloutInput,
	type KeyInput,
	type MemberVoiceState
} from './words.ts';

const FIXTURE = new URL('../../../../ios/HollerKeyKit/Fixtures/display.json', import.meta.url);

const MODES = Object.keys(MODE_NAMES) as p.RoomMode[];
const CONTROLS = Object.keys(CONTROL_NAMES) as p.FloorControl[];

// Every combination of a set of flags, the first flag the highest bit.
function* combinations<K extends string>(keys: readonly K[]): Generator<Record<K, boolean>> {
	for (let bits = 0; bits < 1 << keys.length; bits++) {
		yield Object.fromEntries(
			keys.map((key, at) => [key, (bits & (1 << (keys.length - 1 - at))) !== 0])
		) as Record<K, boolean>;
	}
}
const bitsOf = (flags: Record<string, boolean>, keys: readonly string[]) =>
	keys.map((key) => (flags[key] ? '1' : '0')).join('');

const CALLOUT_FLAGS = [
	'transmitting',
	'busy',
	'joining',
	'walkie',
	'open',
	'inVoice',
	'listening'
] as const satisfies readonly (keyof CalloutInput)[];
const KEY_FLAGS = [
	'inVoice',
	'joining',
	'walkie',
	'listening',
	'selfMuted',
	'deafened',
	'transmitting',
	'latched',
	'busy',
	'waiting',
	'toggle'
] as const satisfies readonly (keyof KeyInput)[];
const HOLDER = 'Echo Heron 42';
const SPEAKER = 'Night Owl 7';

export function display() {
	return {
		note: 'Written by pnpm ios:fixtures (web/src/lib/room/ios-display.spec.ts). Never edit by hand.',
		consoleActions: CONSOLE_ACTIONS,
		modes: MODES.map((mode) => ({ mode, name: MODE_NAMES[mode] })),
		roomKinds: MODES.flatMap((mode) =>
			[false, true].map((direct) => ({ mode, direct, kind: roomKind({ mode, direct }) }))
		),
		keeps: [false, true].map((persistent) => ({
			persistent,
			name: persistent ? KEEP_NAMES.persistent : KEEP_NAMES.ephemeral,
			hint: keepHint(persistent)
		})),
		controls: CONTROLS.map((control) => ({
			control,
			name: CONTROL_NAMES[control],
			hint: controlHint(control)
		})),
		// One line a case: the flags as bits in `calloutFlags`' order, then whether a
		// holder and a speaker are named (HOLDER, SPEAKER), then what the line says.
		calloutFlags: CALLOUT_FLAGS,
		calloutNames: { holder: HOLDER, speaker: SPEAKER },
		callouts: [...combinations(CALLOUT_FLAGS)].flatMap((flags) =>
			[false, true].flatMap((holder) =>
				[false, true].map(
					(speaker) =>
						`${bitsOf(flags, CALLOUT_FLAGS)} ${holder ? 1 : 0}${speaker ? 1 : 0} ${callout({
							...flags,
							holder: holder ? HOLDER : null,
							speaker: speaker ? SPEAKER : null
						})}`
				)
			)
		),
		// One line a case: the flags as bits in `keyFlags`' order, then top|small.
		keyFlags: KEY_FLAGS,
		keyLabels: [...combinations(KEY_FLAGS)].map((flags) => {
			const label = keyLabel(flags);
			return `${bitsOf(flags, KEY_FLAGS)} ${label.top}|${label.small}`;
		}),
		badges: (['talking', 'muted', 'deafened', 'listening', 'out', null] as const).map(
			(state: MemberVoiceState | null) => ({ state, badge: memberBadge(state) })
		),
		hereCounts: [
			[1, 50],
			[2, 2],
			[50, 50]
		].map(([count, capacity]) => ({ count, capacity, text: hereCount(count!, capacity!) }))
	};
}

it('display.json is what words.ts says', () => {
	const text = JSON.stringify(display(), null, '\t') + '\n';
	if (process.env.IOS_FIXTURES === 'write') writeFileSync(FIXTURE, text);
	expect(
		readFileSync(FIXTURE, 'utf8') === text,
		'display.json is stale: run pnpm ios:fixtures'
	).toBe(true);
});
