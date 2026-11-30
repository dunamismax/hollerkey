// What the console and the room screen say, shared with the iPhone and iPad
// app (P4.1): the app's `RoomWords` (HollerKeyKit/Display) must say the same,
// which `ios-display.spec.ts` writes to display.json and DisplayParityTests
// checks. Each later screen that both clients show adds its words here.
import type * as p from '../protocol-v1.ts';

/** What the console's four keys make. */
export type ConsoleAction = 'walkie_talkie' | 'line' | 'call' | 'meeting';

/** The console's keys, in order: a label, a line of hint, and the glyph drawn left of them. */
export const CONSOLE_ACTIONS: readonly {
	id: ConsoleAction;
	label: string;
	hint: string;
	glyph: string;
}[] = [
	{
		id: 'walkie_talkie',
		label: 'New Walkie-Talkie',
		hint: 'Push to talk, one speaker at a time',
		glyph: 'radio'
	},
	{ id: 'line', label: 'Drop a Line', hint: 'A 1-on-1 call with a one-time link', glyph: 'line' },
	{
		id: 'call',
		label: 'Start Group Call',
		hint: 'Everyone talks at once, up to 50',
		glyph: 'call'
	},
	{ id: 'meeting', label: 'Start Group Meeting', hint: 'Raise a hand to speak', glyph: 'meeting' }
];

/** The three modes, as a room's tag names them. */
export const MODE_NAMES: Readonly<Record<p.RoomMode, string>> = {
	walkie_talkie: 'Walkie-Talkie',
	call: 'Group Call',
	meeting: 'Group Meeting'
};

/** A room's tag: a Drop a Line call, or its mode. */
export const roomKind = (room: Pick<p.RoomState, 'direct' | 'mode'>): string =>
	room.direct ? 'Drop a Line' : MODE_NAMES[room.mode];

/** The console's room options: how long a room is kept, and what each choice means. */
export const KEEP_NAMES = { ephemeral: 'Ephemeral', persistent: 'Persistent' } as const;
export const keepHint = (persistent: boolean): string =>
	persistent
		? 'A Persistent Channel is kept, with a link that keeps working, until nobody joins it for 30 days.'
		: 'An ephemeral room is never written down, and is gone the moment it empties.';

/** How a Walkie-Talkie channel shares the air, as the console's choice names it. */
export const CONTROL_NAMES: Readonly<Record<p.FloorControl, string>> = {
	single: 'Floor control',
	open: 'Open PTT'
};
export const controlHint = (control: p.FloorControl): string =>
	control === 'single'
		? 'One speaker at a time, for up to 60 seconds; others hear a busy tone.'
		: 'Anyone keys up at any time.';
