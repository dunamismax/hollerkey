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

/** What the Walkie-Talkie screen's status line says (P3.2), from what stands now. */
export type CalloutInput = {
	transmitting: boolean;
	busy: boolean;
	/** The callsign of whoever holds the floor, or null. */
	holder: string | null;
	/** Whoever is heard: the floor's holder, or someone speaking in a call. */
	speaker: string | null;
	joining: boolean;
	walkie: boolean;
	/** The channel is Open PTT. */
	open: boolean;
	inVoice: boolean;
	listening: boolean;
};

export function callout(s: CalloutInput): string {
	if (s.transmitting) return 'You are on the air.';
	if (s.busy) return s.holder ? `Busy: ${s.holder} has the floor.` : 'Busy.';
	if (s.speaker) return `${s.speaker} is on the air.`;
	if (s.joining) return 'Tuning in to voice…';
	if (s.walkie && s.open) return 'Open PTT: anyone keys up.';
	if (s.walkie) return 'Channel clear.';
	if (!s.inVoice) return 'Not in voice yet.';
	return s.listening ? 'Listening only.' : 'In the call.';
}

/** What the talk key says: a word on top and a smaller line under it. */
export type KeyInput = {
	inVoice: boolean;
	joining: boolean;
	walkie: boolean;
	listening: boolean;
	selfMuted: boolean;
	deafened: boolean;
	transmitting: boolean;
	latched: boolean;
	busy: boolean;
	/** The key is down and the floor not answered yet. */
	waiting: boolean;
	/** The key is tapped on and off instead of held (the Tap mode setting). */
	toggle: boolean;
};

export function keyLabel(s: KeyInput): { top: string; small: string } {
	if (!s.inVoice) return { top: 'Join', small: s.joining ? 'Joining…' : 'Voice' };
	if (!s.walkie) {
		if (s.listening) return { top: 'Listen', small: 'Only' };
		return s.selfMuted
			? { top: 'Muted', small: 'Tap to talk' }
			: { top: 'Live', small: 'Tap to mute' };
	}
	if (s.listening) return { top: 'Listen', small: 'Only' };
	if (s.deafened) return { top: 'Deaf', small: 'Hear to talk' };
	if (s.transmitting) return { top: 'TX', small: s.latched ? 'Latched · tap' : 'On the air' };
	if (s.busy) return { top: 'Busy', small: 'In use' };
	if (s.waiting) return { top: 'Key', small: 'Asking…' };
	return { top: 'Key', small: s.toggle ? 'Tap to talk' : 'Hold to talk' };
}

/** How a member stands in voice, as the member strip's badge says it; none while talking. */
export type MemberVoiceState = 'talking' | 'muted' | 'deafened' | 'listening' | 'out';

export function memberBadge(state: MemberVoiceState | null): string | null {
	switch (state) {
		case 'deafened':
			return 'Deafened';
		case 'muted':
			return 'Muted';
		case 'listening':
			return 'Listen only';
		case 'out':
			return 'Not in voice';
		default:
			return null;
	}
}

/** The member strip's heading: how many are here of how many the room holds. */
export const hereCount = (count: number, capacity: number): string =>
	`${count} of ${capacity} here`;
