// Saved Channel Presets (P2.5b, D-5): eight dial positions, CH 1 to CH 8,
// each holding a room's link (its `#k=` Room Secret included), a label and
// its mode, for switching channels like a radio's dial. They live in this
// browser's localStorage alone and are never sent anywhere: no request here,
// and the server knows nothing of them. Pure: the page hands in its storage.
import type * as p from '../protocol-v1.ts';
import { INVITE_CODE, SPOKEN_CODE } from './codes.ts';

/** How many dial positions there are. */
export const PRESET_SLOTS = 8;

/** Where they are kept. */
export const PRESETS_KEY = 'hollerkey.presets.v1';

/** The longest label kept. */
export const LABEL_MAX = 32;

const MODES: readonly p.RoomMode[] = ['walkie_talkie', 'call', 'meeting'];

/** One saved channel. */
export interface Preset {
	/** The room's link on this site: `/r/<code>`, then its fragment, if any. */
	link: string;
	label: string;
	mode: p.RoomMode;
}

/** The dial: one entry per position, null where nothing is saved. */
export type Dial = (Preset | null)[];

/** What a storage holds that this needs: localStorage, or a stand-in in tests. */
export type PresetStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Whether a link is a room's link on this site, as a preset keeps it. */
export function isRoomLink(link: string): boolean {
	const match = /^\/r\/([^/#?]+)(#[A-Za-z0-9_=&.~-]*)?$/.exec(link);
	return match !== null && (INVITE_CODE.test(match[1]) || SPOKEN_CODE.test(match[1]));
}

function presetOf(value: unknown): Preset | null {
	if (typeof value !== 'object' || value === null) return null;
	const { link, label, mode } = value as Record<string, unknown>;
	if (typeof link !== 'string' || !isRoomLink(link)) return null;
	if (typeof label !== 'string' || !MODES.includes(mode as p.RoomMode)) return null;
	return { link, label: cleanLabel(label), mode: mode as p.RoomMode };
}

/** A label as kept: one line, trimmed, at most {@link LABEL_MAX} characters. */
export function cleanLabel(label: string): string {
	return label.replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX) || 'Channel';
}

/** The dial as this browser keeps it; an empty one if nothing, or nothing readable, is kept. */
export function readDial(storage: PresetStorage | null): Dial {
	const dial: Dial = Array.from({ length: PRESET_SLOTS }, () => null);
	let kept: unknown;
	try {
		kept = JSON.parse(storage?.getItem(PRESETS_KEY) ?? 'null');
	} catch {
		return dial;
	}
	if (!Array.isArray(kept)) return dial;
	for (let slot = 0; slot < PRESET_SLOTS; slot += 1) dial[slot] = presetOf(kept[slot]);
	return dial;
}

function write(storage: PresetStorage, dial: Dial): void {
	storage.setItem(PRESETS_KEY, JSON.stringify(dial));
}

/**
 * Keep a channel: in the position that already holds its link, else the
 * first free one. Returns that position (0 for CH 1), or null when the dial
 * is full.
 */
export function savePreset(storage: PresetStorage, preset: Preset): number | null {
	if (!isRoomLink(preset.link)) throw new Error('a preset keeps a room’s link on this site');
	const dial = readDial(storage);
	let slot = dial.findIndex((kept) => kept?.link === preset.link);
	if (slot === -1) slot = dial.findIndex((kept) => kept === null);
	if (slot === -1) return null;
	dial[slot] = { ...preset, label: cleanLabel(preset.label) };
	write(storage, dial);
	return slot;
}

/** Empty one position. */
export function forgetPreset(storage: PresetStorage, slot: number): void {
	const dial = readDial(storage);
	if (slot < 0 || slot >= PRESET_SLOTS) return;
	dial[slot] = null;
	write(storage, dial);
}
