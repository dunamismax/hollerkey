// What a person chose about voice, kept in this browser (P1.5, ported from
// RiverMind Poker): whether they talk or only listen, the microphone and its
// processing (the browser's own, RNNoise, the noise gate), the Opus preset,
// the speakers, spatial playback, and the volume and mute they gave each
// person. Nothing here leaves the browser.
//
// Storage may be missing or refuse (a private window, blocked site data), so
// every read and write is guarded and a person without it gets the defaults.

// The Opus presets a person may choose (D-4, docs/voice.md): every one mono,
// 20 ms frames, in-band FEC and DTX, and silent while paused (room.ts).
export const PRESETS = ['low', 'standard', 'studio'] as const;
export type Preset = (typeof PRESETS)[number];

// What a room is for, which sets the standard preset's bitrate: a walkie-talkie
// channel carries short turns and takes less than a call.
export type VoiceUse = 'call' | 'walkie';

// The average bitrate each preset asks the encoder for, in bits a second.
export function bitrateOf(preset: Preset, use: VoiceUse = 'call'): number {
	switch (preset) {
		case 'low':
			return 24_000;
		case 'standard':
			return use === 'walkie' ? 48_000 : 64_000;
		case 'studio':
			return 96_000;
	}
}

export const TALK_KEY_MODES = ['hold', 'toggle'] as const;
export type TalkKeyMode = (typeof TALK_KEY_MODES)[number];

export type VoiceSettings = {
	// Join rooms listening only, with no microphone asked for.
	listenOnly: boolean;
	// The microphone and the speakers by device id; null for the default.
	input: string | null;
	output: string | null;
	// The browser's own processing of the microphone.
	echoCancellation: boolean;
	noiseSuppression: boolean;
	autoGainControl: boolean;
	// RNNoise on top of it.
	denoise: boolean;
	// The noise gate (voice activity detection): nothing is sent while the
	// microphone stays under a level set by `sensitivity`, from 0 (opens only
	// for a loud voice) to 1 (opens for almost anything).
	gate: boolean;
	sensitivity: number;
	preset: Preset;
	// Each voice from its own place, left to right.
	spatial: boolean;
	// Radio earcons (earcons.ts): whether they sound, and how loud, from 0 to 1.
	earcons: boolean;
	earconVolume: number;
	// How the Walkie-Talkie key works: held down to talk (a slide up latches
	// it), or tapped once to start and once to stop.
	talkKey: TalkKeyMode;
	// By public reference: a volume from 0 to 2, and a mute of this person's own.
	volumes: Record<string, number>;
	mutes: Record<string, boolean>;
};

export const DEFAULTS: VoiceSettings = {
	listenOnly: false,
	input: null,
	output: null,
	echoCancellation: true,
	noiseSuppression: true,
	autoGainControl: true,
	denoise: true,
	gate: false,
	sensitivity: 0.5,
	preset: 'standard',
	spatial: true,
	earcons: true,
	earconVolume: 0.6,
	talkKey: 'hold',
	volumes: {},
	mutes: {}
};

export const STORAGE_KEY = 'hollerkey.voice';
// A browser keeps this many people's volumes and mutes, the latest first.
export const MAX_PEOPLE = 200;

const FLAGS = [
	'listenOnly',
	'echoCancellation',
	'noiseSuppression',
	'autoGainControl',
	'denoise',
	'gate',
	'spatial',
	'earcons'
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isRef = (key: string) => key.length > 0 && key.length <= 64;
const device = (value: unknown) =>
	typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : null;

export const clampVolume = (volume: number): number =>
	Number.isFinite(volume) ? Math.min(2, Math.max(0, Math.round(volume * 100) / 100)) : 1;

export const clampSensitivity = (value: number): number =>
	Number.isFinite(value) ? Math.min(1, Math.max(0, Math.round(value * 100) / 100)) : 0.5;

// Settings as stored, with anything missing or malformed at its default.
export function parseSettings(text: string | null): VoiceSettings {
	const settings: VoiceSettings = { ...DEFAULTS, volumes: {}, mutes: {} };
	if (text === null) return settings;
	let stored: unknown;
	try {
		stored = JSON.parse(text);
	} catch {
		return settings;
	}
	if (!isRecord(stored)) return settings;
	for (const flag of FLAGS) {
		if (typeof stored[flag] === 'boolean') settings[flag] = stored[flag];
	}
	settings.input = device(stored.input);
	settings.output = device(stored.output);
	if (typeof stored.sensitivity === 'number') {
		settings.sensitivity = clampSensitivity(stored.sensitivity);
	}
	if (typeof stored.earconVolume === 'number') {
		settings.earconVolume = clampSensitivity(stored.earconVolume);
	}
	if (PRESETS.includes(stored.preset as Preset)) settings.preset = stored.preset as Preset;
	if (TALK_KEY_MODES.includes(stored.talkKey as TalkKeyMode)) {
		settings.talkKey = stored.talkKey as TalkKeyMode;
	}
	if (isRecord(stored.volumes)) {
		for (const [ref, volume] of Object.entries(stored.volumes)) {
			if (isRef(ref) && typeof volume === 'number') settings.volumes[ref] = clampVolume(volume);
		}
	}
	if (isRecord(stored.mutes)) {
		for (const [ref, muted] of Object.entries(stored.mutes)) {
			if (isRef(ref) && typeof muted === 'boolean') settings.mutes[ref] = muted;
		}
	}
	return settings;
}

// Keep the newest `MAX_PEOPLE` entries of a per-person map.
function newest<T>(map: Record<string, T>): Record<string, T> {
	const entries = Object.entries(map);
	return Object.fromEntries(entries.slice(Math.max(0, entries.length - MAX_PEOPLE)));
}

export function serializeSettings(settings: VoiceSettings): string {
	return JSON.stringify({
		...settings,
		volumes: newest(settings.volumes),
		mutes: newest(settings.mutes)
	});
}

export function loadSettings(storage: Storage | null): VoiceSettings {
	try {
		return parseSettings(storage?.getItem(STORAGE_KEY) ?? null);
	} catch {
		return parseSettings(null);
	}
}

export function saveSettings(storage: Storage | null, settings: VoiceSettings): void {
	try {
		storage?.setItem(STORAGE_KEY, serializeSettings(settings));
	} catch {
		// The choices last as long as the page does.
	}
}

// Set a per-person entry, moving it to the newest end.
export function withEntry<T>(map: Record<string, T>, ref: string, value: T): Record<string, T> {
	const rest = { ...map };
	delete rest[ref];
	return { ...rest, [ref]: value };
}
