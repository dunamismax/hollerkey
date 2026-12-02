import { afterEach, describe, expect, it } from 'vitest';
import type * as p from '../protocol-v1.ts';
import type { AudioUse } from '../voice/audio-session.ts';
import type { Microphone } from '../voice/microphone.ts';
import { MicError } from '../voice/microphone.ts';
import type { Playback } from '../voice/playback.ts';
import type { VoiceRoom, VoiceRoomOptions } from '../voice/room.ts';
import {
	BAD_SECRET,
	MIC_GONE,
	NO_ENCRYPTION,
	qualityOf,
	RoomVoice,
	segmentsOf,
	voiceSocketUrl,
	type RoomVoiceDeps
} from './voice.svelte.ts';

// RoomVoice against stand-ins for the voice room, the microphone and playback:
// what it sends, what it shows, and what two real iPhones taught it.

class FakeTrack extends EventTarget {
	readyState: 'live' | 'ended' = 'live';
	end(): void {
		this.readyState = 'ended';
		this.dispatchEvent(new Event('ended'));
	}
}

function fakeMic() {
	const raw = new FakeTrack();
	const mic = {
		raw,
		track: { id: 'processed' },
		denoiseProblem: null,
		ontrack: null,
		closed: false,
		get live() {
			return raw.readyState === 'live';
		},
		meter() {},
		sensitivity: null as number | null,
		setSensitivity(value: number) {
			mic.sensitivity = value;
		},
		level: () => 0.1,
		close() {
			mic.closed = true;
			// A stopped track says nothing itself; a close that did would be the page's own.
			raw.end();
		}
	};
	return mic;
}

function fakePlayback() {
	const playback = {
		started: 0,
		closed: false,
		blocked: false,
		mode: 'direct',
		context: null as { state: string } | null,
		mix: null,
		onchange: null as (() => void) | null,
		start() {
			playback.started += 1;
		},
		async resume() {},
		setDeafened() {},
		spatial: null as boolean | null,
		setSpatial(on: boolean) {
			playback.spatial = on;
		},
		output: undefined as string | null | undefined,
		async setOutput(device: string | null) {
			playback.output = device;
			return true;
		},
		add() {},
		remove() {},
		has: () => false,
		setVolume() {},
		setPan() {},
		close() {
			playback.closed = true;
		}
	};
	return playback;
}

type Calls = {
	bitrates: number[];
	sending: boolean[];
	tracks: unknown[];
	closed: number;
	options: VoiceRoomOptions | null;
};

function fakeVoice(calls: Calls) {
	return {
		people: [],
		epoch: null,
		silencedUntil: null,
		transports: { send: null, recv: null },
		async setSending(on: boolean) {
			calls.sending.push(on);
		},
		async setStatus() {},
		async setBitrate(bitrate: number) {
			calls.bitrates.push(bitrate);
		},
		async setTrack(track: unknown) {
			calls.tracks.push(track);
		},
		async deafen() {},
		async mute() {},
		members() {},
		close() {
			calls.closed += 1;
		}
	} as unknown as VoiceRoom;
}

function setup(change: Partial<RoomVoiceDeps> = {}) {
	const calls: Calls = { bitrates: [], sending: [], tracks: [], closed: 0, options: null };
	const uses: AudioUse[] = [];
	const logs: string[] = [];
	const playback = fakePlayback();
	const opened: ReturnType<typeof fakeMic>[] = [];
	let grants = 0;
	const deps: RoomVoiceDeps = {
		grant: async (room) => {
			grants += 1;
			return { room, member: 1, token: `token-${grants}`, url: '/voice' };
		},
		join: async (options) => {
			calls.options = options;
			return fakeVoice(calls);
		},
		explain: (code) => (code === 1000 ? null : `closed ${code}`),
		openMic: async () => {
			const mic = fakeMic();
			opened.push(mic);
			return mic as unknown as Microphone;
		},
		playback: () => playback as unknown as Playback,
		canEncrypt: () => true,
		storage: () => null,
		audioFor: (use) => uses.push(use),
		at: () => ({ protocol: 'https:', host: 'hollerkey.test' }),
		log: (line) => logs.push(line),
		...change
	};
	const voice = new RoomVoice(deps);
	const sent: (p.FloorClaimMessage | p.FloorReleaseMessage | p.FloorBreakInMessage)[] = [];
	voice.connect((message) => sent.push(message));
	const grantsMade = () => grants;
	return { voice, calls, uses, logs, playback, opened, sent, grantsMade };
}

const ROOM: p.RoomState = {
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
	members: [
		{ member: 1, ref: 'me', callsign: 'Kilo' },
		{ member: 2, ref: 'them', callsign: 'Lima' }
	],
	locked: false,
	lobby: false,
	hands: [],
	waiting: []
};

let made: RoomVoice[] = [];
afterEach(() => {
	for (const voice of made) voice.destroy();
	made = [];
});

async function joined(withMic = true, change: Partial<RoomVoiceDeps> = {}) {
	const world = setup(change);
	made.push(world.voice);
	world.voice.setRoom(ROOM, 'me');
	await world.voice.join(withMic);
	return world;
}

describe('RoomVoice', () => {
	it('joins a channel’s voice with its token on the page’s own origin, sending nothing until the key is down', async () => {
		const { voice, calls, uses, playback } = await joined();
		expect(voice.phase).toBe('in');
		expect(voice.mode).toBe('talk');
		expect(playback.started).toBe(1);
		expect(calls.options).toMatchObject({
			url: 'wss://hollerkey.test/voice',
			room: 'room-1',
			psk: null,
			sending: false,
			members: [
				{ publicRef: 'me', member: 1 },
				{ publicRef: 'them', member: 2 }
			]
		});
		expect(uses.at(-1)).toBe('talk');
		expect(voice.live).toBe(false);
	});

	it('transmits on a granted floor and stops when the key comes up', async () => {
		const { voice, calls, sent } = await joined();
		voice.press();
		expect(sent).toEqual([{ type: 'floor.claim', room: 'room-1' }]);
		expect(voice.live).toBe(false);
		voice.heard({ type: 'floor.granted', room: 'room-1', left_ms: 60_000 });
		expect(voice.talk).toBe('transmitting');
		expect(voice.live).toBe(true);
		expect(calls.sending.at(-1)).toBe(true);
		voice.lift();
		expect(sent.at(-1)).toEqual({ type: 'floor.release', room: 'room-1' });
		expect(calls.sending.at(-1)).toBe(false);
	});

	it('lets go of the key and the floor when the page is hidden or loses focus, even latched', async () => {
		const { voice, sent, calls } = await joined();
		voice.latch();
		voice.heard({ type: 'floor.granted', room: 'room-1', left_ms: 60_000 });
		expect(voice.latched).toBe(true);
		expect(voice.live).toBe(true);
		voice.hidden();
		expect(voice.latched).toBe(false);
		expect(voice.live).toBe(false);
		expect(sent.at(-1)).toEqual({ type: 'floor.release', room: 'room-1' });
		expect(calls.sending.at(-1)).toBe(false);
	});

	it('lets go when the audio context is interrupted', async () => {
		const { voice, playback, sent } = await joined();
		voice.press();
		voice.heard({ type: 'floor.granted', room: 'room-1', left_ms: 60_000 });
		playback.context = { state: 'interrupted' };
		playback.onchange?.();
		expect(voice.live).toBe(false);
		expect(sent.at(-1)).toEqual({ type: 'floor.release', room: 'room-1' });
	});

	it('lets go when the system mutes the hardware microphone', async () => {
		const { voice, opened, sent } = await joined();
		voice.press();
		voice.heard({ type: 'floor.granted', room: 'room-1', left_ms: 60_000 });
		opened[0].raw.dispatchEvent(new Event('mute'));
		expect(voice.live).toBe(false);
		expect(sent.at(-1)).toEqual({ type: 'floor.release', room: 'room-1' });
	});

	it('opens a microphone that ended once more, and keeps it', async () => {
		const { voice, opened, calls } = await joined();
		opened[0].raw.end();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(opened).toHaveLength(2);
		expect(voice.mode).toBe('talk');
		expect(voice.notice).toBeNull();
		expect(calls.tracks.at(-1)).toEqual({ id: 'processed' });
	});

	it('listens only, says so and is off the floor when the microphone cannot be opened again', async () => {
		const mics: ReturnType<typeof fakeMic>[] = [];
		const world = await joined(true, {
			openMic: async () => {
				if (mics.length > 0) throw new MicError('no-device');
				const mic = fakeMic();
				mics.push(mic);
				return mic as unknown as Microphone;
			}
		});
		world.voice.press();
		world.voice.heard({ type: 'floor.granted', room: 'room-1', left_ms: 60_000 });
		expect(world.voice.live).toBe(true);
		mics[0].raw.end();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(world.voice.mode).toBe('listen');
		expect(world.voice.notice).toBe(MIC_GONE);
		expect(world.voice.micProblem).toMatch(/microphone/i);
		expect(world.voice.live).toBe(false);
		expect(world.sent.at(-1)).toEqual({ type: 'floor.release', room: 'room-1' });
		expect(world.calls.tracks.at(-1)).toBeNull();
		expect(world.uses.at(-1)).toBe('listen');
	});

	it('does not take its own close of the microphone for a failure', async () => {
		const { voice, opened } = await joined();
		voice.listenOnly();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(opened[0].closed).toBe(true);
		expect(opened).toHaveLength(1);
		expect(voice.mode).toBe('listen');
		expect(voice.notice).toBeNull();
	});

	it('is busy while joining, and a second click does nothing', async () => {
		let release: () => void = () => {};
		const waiting = new Promise<void>((resolve) => (release = resolve));
		const world = setup({
			grant: async (room) => {
				await waiting;
				return { room, member: 1, token: 't', url: '/voice' };
			}
		});
		made.push(world.voice);
		world.voice.setRoom(ROOM, 'me');
		const first = world.voice.join(false);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(world.voice.busy).toBe(true);
		await world.voice.join(false);
		release();
		await first;
		expect(world.voice.busy).toBe(false);
		expect(world.voice.phase).toBe('in');
		expect(world.voice.mode).toBe('listen');
		expect(world.uses.at(-1)).toBe('listen');
	});

	it('says in words why voice did not start', async () => {
		const unencrypted = await joined(true, { canEncrypt: () => false });
		expect(unencrypted.voice.phase).toBe('failed');
		expect(unencrypted.voice.failure).toBe(NO_ENCRYPTION);

		const refused = await joined(true, {
			join: async () => {
				throw Object.assign(new Error('closed'), { code: 4409 });
			}
		});
		expect(refused.voice.failure).toBe('closed 4409');
		expect(refused.opened[0].closed).toBe(true);
		expect(refused.playback.closed).toBe(true);

		const lost = await joined(true, {
			grant: async () => {
				throw new Error('The server cannot be reached');
			}
		});
		expect(lost.voice.failure).toMatch(/^Voice could not start: The server cannot be reached/);

		const denied = await joined(true, {
			openMic: async () => {
				throw new MicError('denied');
			}
		});
		expect(denied.voice.phase).toBe('in');
		expect(denied.voice.mode).toBe('listen');
		expect(denied.voice.micProblem).toMatch(/microphone/i);
	});

	it('locks voice with the link’s Room Secret, and refuses a damaged one', async () => {
		const world = setup();
		made.push(world.voice);
		world.voice.setRoom(ROOM, 'me');
		world.voice.setSecret({ kind: 'link', secret: new Uint8Array(16).fill(7) });
		await world.voice.join(false);
		const psk = world.calls.options?.psk;
		expect(psk?.id).toBeInstanceOf(Uint8Array);
		expect(psk?.secret).toHaveLength(32);

		const damaged = setup();
		made.push(damaged.voice);
		damaged.voice.setRoom(ROOM, 'me');
		damaged.voice.setSecret({ kind: 'invalid' });
		await damaged.voice.join(false);
		expect(damaged.voice.failure).toBe(BAD_SECRET);
		expect(damaged.grantsMade()).toBe(0);
	});

	it('ends voice in words when the room’s voice closes, and quietly for a close on purpose', async () => {
		const { voice, calls, uses } = await joined();
		calls.options?.onclose?.(4504, 'unreachable');
		expect(voice.phase).toBe('failed');
		expect(voice.failure).toBe('closed 4504');
		expect(uses.at(-1)).toBe('out');
		const again = await joined();
		again.calls.options?.onclose?.(1000, '');
		expect(again.voice.phase).toBe('out');
		expect(again.voice.failure).toBeNull();
	});

	it('talks with an open microphone in a Call, and mutes there', async () => {
		const world = setup();
		made.push(world.voice);
		world.voice.setRoom({ ...ROOM, mode: 'call', floor: null }, 'me');
		await world.voice.join(true);
		expect(world.calls.options?.sending).toBe(true);
		world.voice.press();
		expect(world.sent).toEqual([]);
		world.voice.toggleSelfMute();
		expect(world.calls.sending.at(-1)).toBe(false);
	});

	it('reads the keyboard: Space and V talk, but not while typing', async () => {
		const { voice, sent } = await joined();
		const key = (type: 'keydown' | 'keyup', key: string, target: EventTarget | null = null) => {
			const event = { type, key, target, repeat: false, prevented: false } as unknown as {
				prevented: boolean;
			} & KeyboardEvent;
			Object.assign(event, {
				preventDefault: () => (event.prevented = true),
				ctrlKey: false,
				metaKey: false,
				altKey: false
			});
			(type === 'keydown' ? voice.keydown : voice.keyup)(event);
			return event.prevented;
		};
		expect(key('keydown', ' ')).toBe(true);
		expect(sent.at(-1)?.type).toBe('floor.claim');
		key('keyup', ' ');
		expect(sent.at(-1)?.type).toBe('floor.release');
		key('keydown', 'v');
		key('keyup', 'v');
		expect(sent.map((one) => one.type)).toEqual([
			'floor.claim',
			'floor.release',
			'floor.claim',
			'floor.release'
		]);
	});
});

describe('RoomVoice for the safety and settings sheets (P3.4)', () => {
	it('shows who holds the keys, marks a stranger, and holds the microphone while one is there', async () => {
		const { voice, calls } = await joined();
		const roster = [
			{ leaf: 0, identity: { publicRef: 'me', member: 1 } },
			{ leaf: 1, identity: { publicRef: 'them', member: 2 } },
			{ leaf: 3, identity: null }
		];
		calls.options!.onepoch!({
			epoch: 7n,
			leaf: 0,
			code: ['able', 'baker', 'charlie', 'dog'],
			members: { ok: false, strangers: [roster[2]] },
			roster
		});
		expect(voice.group).toEqual({
			epoch: '7',
			leaf: 0,
			leaves: [
				{ leaf: 0, ref: 'me', member: 1, stranger: false },
				{ leaf: 1, ref: 'them', member: 2, stranger: false },
				{ leaf: 3, ref: null, member: null, stranger: true }
			]
		});
		expect(voice.strangers).toBe(true);
		voice.press();
		voice.heard({ type: 'floor.granted', room: 'room-1', left_ms: 60_000 });
		expect(voice.live).toBe(false);
		// The stranger is gone in the next epoch: the sheet says so, and the key works.
		calls.options!.onepoch!({
			epoch: 8n,
			leaf: 0,
			code: ['echo', 'fox', 'golf', 'hotel'],
			members: { ok: true, strangers: [] },
			roster: roster.slice(0, 2)
		});
		expect(voice.group?.leaves.map((one) => one.stranger)).toEqual([false, false]);
		expect(voice.strangers).toBe(false);
		voice.leave();
		expect(voice.group).toBeNull();
		expect(voice.code).toBeNull();
	});

	it('names how the room is locked, never the secret', () => {
		const { voice } = setup();
		made.push(voice);
		expect(voice.secretKind).toBe('none');
		voice.setSecret({ kind: 'passphrase', phrase: 'a long enough passphrase' });
		expect(voice.secretKind).toBe('passphrase');
		voice.setSecret({ kind: 'link', secret: new Uint8Array(16) });
		expect(voice.secretKind).toBe('link');
	});

	it('applies a changed setting at once to the voice it is in', async () => {
		const { voice, calls, opened, playback } = await joined();
		expect(opened).toHaveLength(1);
		voice.set('input', 'mic-2');
		await new Promise((done) => setTimeout(done, 0));
		expect(opened).toHaveLength(2);
		expect(opened[0].closed).toBe(true);
		expect(calls.tracks.at(-1)).toBe(opened[1].track);
		expect(voice.settings.input).toBe('mic-2');
		voice.set('denoise', false);
		await new Promise((done) => setTimeout(done, 0));
		expect(opened).toHaveLength(3);
		voice.set('sensitivity', 0.8);
		expect(opened[2].sensitivity).toBe(0.8);
		voice.set('preset', 'studio');
		voice.set('preset', 'low');
		expect(calls.bitrates).toEqual([96_000, 24_000]);
		voice.set('spatial', false);
		expect(playback.spatial).toBe(false);
		voice.set('output', 'speakers-2');
		expect(playback.output).toBe('speakers-2');
		// Listening only, a microphone setting waits for the microphone.
		voice.listenOnly();
		voice.set('autoGainControl', false);
		await new Promise((done) => setTimeout(done, 0));
		expect(opened).toHaveLength(3);
	});
});

describe('voice helpers', () => {
	it('lights the meter from -60 dBFS up', () => {
		expect(segmentsOf(0)).toBe(0);
		expect(segmentsOf(0.001)).toBe(0);
		expect(segmentsOf(0.01)).toBe(4);
		expect(segmentsOf(0.1)).toBe(8);
		expect(segmentsOf(1)).toBe(12);
	});

	it('rates a connection by its round trip, loss and jitter (P3.3b)', () => {
		expect(qualityOf(0.05, 0)).toBe('good');
		expect(qualityOf(0.05, 0, 0.02)).toBe('good');
		expect(qualityOf(0.05, 0, 0.04)).toBe('fair');
		expect(qualityOf(0.3, 0.01)).toBe('fair');
		expect(qualityOf(0.05, 0.05)).toBe('fair');
		expect(qualityOf(0.6, 0)).toBe('poor');
		expect(qualityOf(0.05, 0.1)).toBe('poor');
		expect(qualityOf(0.05, 0, 0.08)).toBe('poor');
	});

	it('finds the voice service on the page’s own origin', () => {
		expect(voiceSocketUrl('/voice', { protocol: 'http:', host: '127.0.0.1:8000' })).toBe(
			'ws://127.0.0.1:8000/voice'
		);
	});
});
