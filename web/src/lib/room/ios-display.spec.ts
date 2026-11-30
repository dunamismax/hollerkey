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
	CONSOLE_ACTIONS,
	CONTROL_NAMES,
	controlHint,
	KEEP_NAMES,
	keepHint,
	MODE_NAMES,
	roomKind
} from './words.ts';

const FIXTURE = new URL('../../../../ios/HollerKeyKit/Fixtures/display.json', import.meta.url);

const MODES = Object.keys(MODE_NAMES) as p.RoomMode[];
const CONTROLS = Object.keys(CONTROL_NAMES) as p.FloorControl[];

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
		}))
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
