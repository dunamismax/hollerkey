// A room's voice on the room page (P3.2): what the page shows of it and
// what its controls do, over VoiceRoom (src/lib/voice/room.ts).
//
// The page asks to join, with the microphone or listening only; the click
// starts playback before anything waits, so autoplay rules never silence the
// room. In a Walkie-Talkie channel the microphone sends only while the talk
// key (talk-key.ts) is down and the floor allows it; in a Call or a Meeting it
// sends unless the person muted themself.
//
// What two real iPhones taught a page's voice controller is here from the
// start:
//
//   - the hardware microphone track (`mic.raw`) is watched for `ended`, never
//     `mic.track`, which is the processing's own and never ends; the page
//     forgets the microphone before closing it, so its own close is not taken
//     for a failure. A microphone that stops is opened again once; failing
//     that the person listens only, is told so, and is off the floor;
//   - joining shows that it is under way (`busy`, which the page's join
//     controls are disabled by), and every problem with the transport, the
//     keys, noise suppression or the microphone is said in words;
//   - a hidden page, a window that lost focus, a microphone the system muted
//     (an iPhone taking a call) or an interrupted audio context lets go of the
//     talk key, and with it the floor, at once; coming back runs
//     `Playback.resume()` and checks that the microphone is still live.
//
// The page tells the browser what its audio is for (audio-session.ts), where
// the browser has the Audio Session API.
//
// The Room Secret (the `#k=` fragment, or a spoken passphrase) is turned into
// the room's PSK here and goes to VoiceRoom alone: never to the server, a log
// or the page's text.
import type * as p from '../protocol-v1.ts';
import { useAudioFor, type AudioUse } from '../voice/audio-session.ts';
import { Earcons, type Cue } from '../voice/earcons.ts';
import type { Epoch } from '../voice/group-keys.ts';
import type { Identity } from '../voice/group.ts';
import { Microphone, MicError, explainMic } from '../voice/microphone.ts';
import { Playback, SpeakingGate, panAt, type PlaybackOptions } from '../voice/playback.ts';
import { pskFromLink, pskFromPassphrase, type RoomPsk } from '../voice/psk.ts';
import type { Heard, VoicePerson, VoiceRoom, VoiceRoomOptions } from '../voice/room.ts';
import {
	bitrateOf,
	clampVolume,
	loadSettings,
	saveSettings,
	withEntry,
	type VoiceSettings
} from '../voice/settings.ts';
import { CLOSE, type PeerStatus } from '../voice/signalling.ts';
import { voiceGrant } from './client.ts';
import { TalkKey, type TalkState } from './talk-key.ts';

export type Phase =
	// Not in voice: not joined yet, or left.
	| 'out'
	| 'joining'
	| 'in'
	// The connection went and voice is coming back by itself.
	| 'reconnecting'
	| 'failed';

// What a member's row shows of their voice.
export type MemberVoice = {
	// `talking`: their microphone is on (a key held or not); `listening`: listening only.
	state: 'talking' | 'muted' | 'deafened' | 'listening' | 'out';
	speaking: boolean;
	// The viewer muted them here (their audio is paused at the voice service).
	mutedByMe: boolean;
	// How well their audio reaches this page (P3.3b); null until measured.
	quality: Quality | null;
};

export type Quality = 'good' | 'fair' | 'poor';

// A connection's quality from its round trip and jitter (in seconds) and the
// share of packets lost (P1.5's thresholds, with jitter beside them, P3.3b).
export function qualityOf(rtt: number, loss: number, jitter = 0): Quality {
	if (rtt < 0.25 && loss < 0.02 && jitter < 0.03) return 'good';
	if (rtt < 0.5 && loss < 0.08 && jitter < 0.06) return 'fair';
	return 'poor';
}

// What the telemetry drawer shows of the voice this page is in (P3.3b): the
// connection's round trip, jitter and loss as measured, the transport the
// browser chose, and the bitrate asked of the encoder. Never a key.
export type Telemetry = {
	// Milliseconds; null until measured.
	rtt: number | null;
	jitter: number | null;
	// The share of packets lost in the last measure, 0 to 1.
	loss: number;
	transport: 'udp' | 'tcp' | null;
	// Bits a second.
	bitrate: number;
};

// The MLS group as this page holds it in this epoch, for the safety sheet
// (P3.4): every leaf, whom it names, and which of them the room does not know.
export type GroupView = {
	// The epoch's number, as text (it is a 64-bit counter).
	epoch: string;
	// This page's own leaf.
	leaf: number;
	leaves: { leaf: number; ref: string | null; member: number | null; stranger: boolean }[];
};

// A device the browser names: a microphone or speakers.
export type Device = { id: string; label: string };

// Where the site is: the page's own origin.
export type SiteAt = Pick<Location, 'protocol' | 'host'>;

export function voiceSocketUrl(path: string, at: SiteAt): string {
	return `${at.protocol === 'https:' ? 'wss:' : 'ws:'}//${at.host}${path}`;
}

// The secret a room's voice is locked with, as the page has it.
export type RoomSecret =
	| { kind: 'none' }
	| { kind: 'link'; secret: Uint8Array }
	| { kind: 'passphrase'; phrase: string }
	| { kind: 'invalid' };

// What the controller uses of the world, so tests can stand in for it.
export type RoomVoiceDeps = {
	grant(room: string): Promise<p.VoiceGrantResponse>;
	join(options: VoiceRoomOptions): Promise<VoiceRoom>;
	// Why a room's voice ended, in words, by its close code; null for a close on purpose.
	explain(code: number): string | null;
	openMic(settings: VoiceSettings): Promise<Microphone>;
	playback(options: PlaybackOptions): Playback;
	canEncrypt(): boolean;
	storage(): Storage | null;
	audioFor(use: AudioUse): void;
	at(): SiteAt;
	log(line: string): void;
};

let roomModule: typeof import('../voice/room.ts') | null = null;
const loadRoom = async () => (roomModule ??= await import('../voice/room.ts'));

function browserStorage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export const browserDeps: RoomVoiceDeps = {
	grant: voiceGrant,
	join: async (options) => (await loadRoom()).VoiceRoom.join(options),
	explain: (code) =>
		roomModule
			? roomModule.explainClose(code)
			: 'The voice service could not be reached. Reload the page to try again.',
	openMic: (settings) => Microphone.open(settings),
	playback: (options) => new Playback(options),
	canEncrypt: () =>
		typeof RTCRtpScriptTransform !== 'undefined' && typeof globalThis.crypto?.subtle === 'object',
	storage: browserStorage,
	audioFor: (use) => void useAudioFor(use),
	at: () => location,
	log: (line) => console.info(line)
};

// Said when a page comes back from being hidden and its sound needs a tap to start again.
export const PAUSED_WHILE_HIDDEN = 'Your browser paused the sound while the page was hidden.';
export const MIC_RETRYING = 'The microphone stopped. Trying it again…';
export const MIC_GONE = 'The microphone stopped, so you are listening only.';
export const NO_ENCRYPTION =
	'This browser cannot encrypt voice end to end, so voice is off here. Who is in the room and the floor still show. Try a current Chrome, Edge, Firefox or Safari.';
export const BAD_SECRET =
	'This link’s Room Secret is damaged, so its voice cannot be opened. Ask for the link again.';

const QUALITY_MS = 2000;
const LEVEL_MS = 100;

// Whether a key event comes from somewhere the person types.
export const editable = (target: EventTarget | null): boolean => {
	if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
	if (!(target instanceof HTMLInputElement)) return false;
	return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset'].includes(target.type);
};

// A microphone level (0 to 1, root mean square) as lit segments of a 12-segment
// meter: -60 dBFS and below is none, 0 dBFS all twelve.
export function segmentsOf(level: number): number {
	if (!(level > 0)) return 0;
	const db = 20 * Math.log10(level);
	return Math.max(0, Math.min(12, Math.round(((db + 60) / 60) * 12)));
}

export class RoomVoice {
	phase = $state<Phase>('out');
	// Talking with a microphone, or listening only.
	mode = $state<'talk' | 'listen'>('listen');
	// A Call's or a Meeting's own mute; a Walkie-Talkie channel has the talk key instead.
	selfMuted = $state(false);
	deafened = $state(false);
	// The talk key's state (talk-key.ts) and whether it is latched down.
	talk = $state<TalkState>('standby');
	latched = $state(false);
	micProblem = $state<string | null>(null);
	denoiseProblem = $state<string | null>(null);
	failure = $state<string | null>(null);
	notice = $state<string | null>(null);
	// The room's 4-word safety code in this epoch.
	code = $state<string[] | null>(null);
	// Who holds the keys in this epoch (P3.4's safety sheet).
	group = $state.raw<GroupView | null>(null);
	// The microphones and speakers the browser names, once it has given a microphone.
	inputs = $state.raw<Device[]>([]);
	outputs = $state.raw<Device[]>([]);
	// The group holds someone the room does not: this page sends nothing.
	strangers = $state(false);
	silencedUntil = $state<number | null>(null);
	quality = $state<Quality | null>(null);
	telemetry = $state.raw<Telemetry | null>(null);
	// The browser held playback back: a click on “Turn on sound” starts it.
	needsGesture = $state(false);
	// The microphone's level as meter segments, 0 to 12.
	level = $state(0);
	settings = $state<VoiceSettings>(loadSettings(null));
	// The last change to this person's own voice, for screen readers.
	announcement = $state('');
	// The floor's deadline on this page's clock, while someone holds it.
	floorEnds = $state<number | null>(null);

	#deps: RoomVoiceDeps;
	#people = $state<VoicePerson[]>([]);
	#speaking = $state<Record<string, boolean>>({});
	#mySpeaking = $state(false);
	#room: p.RoomState | null = null;
	#ref: string | null = null;
	#secret = $state.raw<RoomSecret>({ kind: 'none' });
	#key: TalkKey | null = null;
	#keyed = $state(false);
	#voice: VoiceRoom | null = null;
	#mic: Microphone | null = null;
	#playback: Playback | null = null;
	#earcons: Earcons | null = null;
	#heard: Record<string, Heard> = {};
	#gate = new SpeakingGate();
	#timers: ReturnType<typeof setInterval>[] = [];
	#lost: { packets: number; lost: number } | null = null;
	// Each voice heard: its packets as last measured, and its quality, by peer.
	#peerLost: Record<string, { packets: number; lost: number }> = {};
	#peerQuality = $state<Record<string, Quality>>({});
	#joining = 0;
	#destroyed = false;
	#listening = false;

	constructor(deps: RoomVoiceDeps = browserDeps) {
		this.#deps = deps;
		this.settings = loadSettings(deps.storage());
		if (typeof document !== 'undefined' && typeof window !== 'undefined') {
			this.#listening = true;
			document.addEventListener('visibilitychange', this.#visibility);
			window.addEventListener('blur', this.#blur);
		}
	}

	get inVoice(): boolean {
		return this.phase === 'in' || this.phase === 'reconnecting';
	}

	// Joining is under way: the page's join controls are disabled.
	get busy(): boolean {
		return this.phase === 'joining';
	}

	get walkie(): boolean {
		return this.#room?.mode === 'walkie_talkie';
	}

	// The microphone is open and sending.
	get live(): boolean {
		return this.inVoice && this.#sendingNow();
	}

	get speakingSelf(): boolean {
		return this.#mySpeaking;
	}

	get canTalk(): boolean {
		return this.inVoice && this.mode === 'talk' && !this.deafened;
	}

	// The room as the room server last told it, and who this page is.
	setRoom(room: p.RoomState, ref: string): void {
		if (this.#destroyed) return;
		const before = this.#room;
		if (before && before.id !== room.id) this.#leaveVoice(false);
		this.#room = room;
		this.#ref = ref;
		if (!this.#key || before?.id !== room.id) {
			this.#key = new TalkKey({
				room: room.id,
				ref,
				send: (message) => this.#send?.(message),
				sending: (on) => {
					this.#keyed = on;
					void this.#apply();
				},
				cue: (cue) => this.#cue(cue),
				onchange: (state) => (this.talk = state)
			});
		}
		this.#key.heard({ type: 'room', room });
		this.#floorChanged(room.floor);
		this.#voice?.members(identities(room));
		if (this.inVoice && before?.id === room.id) {
			const was = before.members.map((one) => one.member);
			const now = room.members.map((one) => one.member);
			if (now.some((one) => !was.includes(one))) this.#cue('join');
			else if (was.some((one) => !now.includes(one))) this.#cue('leave');
		}
		this.#place();
	}

	// Where floor messages go: the room socket.
	#send:
		| ((message: p.FloorClaimMessage | p.FloorReleaseMessage | p.FloorBreakInMessage) => void)
		| null = null;
	connect(
		send: (message: p.FloorClaimMessage | p.FloorReleaseMessage | p.FloorBreakInMessage) => void
	): void {
		this.#send = send;
	}

	// A message from the room socket.
	heard(message: p.ServerMessage): void {
		this.#key?.heard(message);
		if (message.type === 'floor.state' && message.room === this.#room?.id) {
			this.#floorChanged(message.floor);
		}
		if (message.type === 'left' && message.room === this.#room?.id) {
			this.latched = false;
			this.#leaveVoice(false);
			this.phase = 'out';
		}
	}

	// The room socket closed: nothing is sent until it is back.
	socketLost(): void {
		this.latched = false;
		this.#key?.reset();
	}

	setSecret(secret: RoomSecret): void {
		this.#secret = secret;
	}

	get hasSecret(): boolean {
		return this.#secret.kind === 'link' || this.#secret.kind === 'passphrase';
	}

	// How the room's voice is locked here, never the secret itself.
	get secretKind(): RoomSecret['kind'] {
		return this.#secret.kind;
	}

	// Whether the speakers can be chosen in this browser (setSinkId).
	get canChooseOutput(): boolean {
		return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
	}

	// Ask the browser which microphones and speakers it will name.
	async listDevices(): Promise<void> {
		const { inputs, outputs } = await Microphone.devices();
		const named = (one: MediaDeviceInfo): Device => ({ id: one.deviceId, label: one.label });
		this.inputs = inputs.map(named);
		this.outputs = outputs.map(named);
	}

	// A change in the voice settings (P3.4): kept,
	// and applied at once to the voice this page is in.
	set<K extends keyof VoiceSettings>(name: K, value: VoiceSettings[K]): void {
		this.#save({ [name]: value } as Partial<VoiceSettings>);
		switch (name) {
			case 'input':
			case 'echoCancellation':
			case 'noiseSuppression':
			case 'autoGainControl':
			case 'denoise':
			case 'gate':
				if (this.#mic) void this.#reopenMic();
				return;
			case 'sensitivity':
				this.#mic?.setSensitivity(value as number);
				return;
			case 'output':
				void this.#playback?.setOutput(value as string | null);
				return;
			case 'preset':
				void this.#voice?.setBitrate(
					bitrateOf(value as VoiceSettings['preset'], this.walkie ? 'walkie' : 'call')
				);
				return;
			case 'spatial':
				this.#playback?.setSpatial(value as boolean);
				return;
			case 'earcons':
			case 'earconVolume':
				if (this.#earcons) this.#earcons.settings = this.#earconSettings();
				return;
			case 'talkKey':
				this.lift();
				return;
		}
	}

	// Join, from a click: with the microphone, or listening only.
	async join(withMic: boolean): Promise<void> {
		const room = this.#room;
		if (!room || this.busy || this.inVoice || this.#destroyed) return;
		const attempt = ++this.#joining;
		this.failure = null;
		this.notice = null;
		this.phase = 'joining';
		if (!this.#deps.canEncrypt()) {
			this.phase = 'failed';
			this.failure = NO_ENCRYPTION;
			return;
		}
		if (this.#secret.kind === 'invalid') {
			this.phase = 'failed';
			this.failure = BAD_SECRET;
			return;
		}
		// Start playback inside the click, before anything waits.
		this.#playbackStart();
		let psk: RoomPsk | null;
		try {
			psk = await this.#psk(room.id);
		} catch (error) {
			if (attempt !== this.#joining) return;
			this.#stopPlayback();
			this.phase = 'failed';
			this.failure =
				error instanceof Error && error.message === 'the passphrase is too short'
					? 'That passphrase is too short: a room passphrase has at least 12 letters.'
					: 'The Room Secret could not be read. Ask for the link again.';
			return;
		}
		if (attempt !== this.#joining) return;
		if (withMic) await this.#openMic();
		else this.mode = 'listen';
		if (attempt !== this.#joining || this.#destroyed) return;
		try {
			const first = await this.#deps.grant(room.id);
			let fresh = true;
			const token = async () => {
				if (fresh) {
					fresh = false;
					return first.token;
				}
				return (await this.#deps.grant(room.id)).token;
			};
			const voice = await this.#deps.join({
				url: voiceSocketUrl(first.url, this.#deps.at()),
				room: room.id,
				token,
				psk,
				track: this.#mic?.track ?? null,
				members: identities(this.#room ?? room),
				muted: this.#mutedRefs(),
				sending: this.#sendingNow(),
				status: this.#status(),
				deafened: this.deafened,
				bitrate: bitrateOf(this.settings.preset, this.walkie ? 'walkie' : 'call'),
				onepoch: (epoch) => this.#epoch(epoch),
				onmembers: (epoch) => this.#epoch(epoch),
				onheard: (heard) => this.#hear(heard),
				onended: (heard) => this.#unhear(heard),
				onchange: () => this.#changed(),
				onclose: (code) => this.#closed(voice, code),
				onreconnecting: () => {
					if (this.#voice === voice) this.phase = 'reconnecting';
				},
				onreconnected: () => {
					if (this.#voice !== voice) return;
					this.phase = 'in';
					this.#changed();
				},
				log: (line) => this.#deps.log(line)
			});
			if (attempt !== this.#joining || this.#destroyed) {
				voice.close();
				return;
			}
			this.#voice = voice;
			this.phase = 'in';
			this.announcement =
				this.mode === 'talk' ? 'You are in voice.' : 'You are in voice, listening only.';
			this.#changed();
			this.#watch();
			await this.#apply();
		} catch (error) {
			if (attempt !== this.#joining) return;
			this.#leaveVoice(false);
			this.phase = 'failed';
			this.failure = this.#joinFailure(error);
		}
	}

	#joinFailure(error: unknown): string {
		const code = (error as { code?: unknown } | null)?.code;
		if (code === 'full') return this.#deps.explain(CLOSE.full) ?? '';
		if (typeof code === 'number') {
			return this.#deps.explain(code) ?? 'Voice closed before it started. Join again.';
		}
		const status = (error as { status?: unknown } | null)?.status;
		const message = error instanceof Error ? error.message : String(error);
		if (typeof status === 'number') return `Voice could not start: ${message}`;
		return `Voice could not start: ${message}. Who is in the room and the floor still show.`;
	}

	// Leave voice, from a click; the room stays.
	leave(): void {
		this.#leaveVoice(true);
		this.phase = 'out';
	}

	// Start the microphone, for someone listening only.
	speak(): void {
		if (!this.inVoice || this.busy) return;
		this.#playbackStart();
		void (async () => {
			if (!(await this.#openMic())) return;
			await this.#voice?.setTrack(this.#mic!.track);
			await this.#apply();
		})();
	}

	// Stop the microphone and keep listening.
	listenOnly(): void {
		this.lift();
		this.mode = 'listen';
		this.#closeMic();
		void this.#voice?.setTrack(null);
		void this.#apply();
	}

	// “Turn on sound”, from a click.
	resumeSound(): void {
		void this.#playback?.resume().then(() => this.#syncPlayback());
	}

	toggleSelfMute(): void {
		if (!this.inVoice || this.mode === 'listen') return;
		this.selfMuted = !this.selfMuted;
		this.announcement = this.selfMuted ? 'Your microphone is muted.' : 'Your microphone is on.';
		void this.#apply();
	}

	toggleDeafen(): void {
		if (!this.inVoice) return;
		this.deafened = !this.deafened;
		if (this.deafened) this.lift();
		this.announcement = this.deafened
			? 'Voice is silenced: you hear nobody, and your microphone is off.'
			: 'You hear the room again.';
		this.#playback?.setDeafened(this.deafened);
		void this.#voice?.deafen(this.deafened);
		void this.#apply();
	}

	toggleEarcons(): void {
		this.set('earcons', !this.settings.earcons);
	}

	// The settings drawer's test of the beeps: the Roger Beep, as the room would play it.
	beep(): void {
		this.#cue('roger');
	}

	setTalkKeyMode(mode: VoiceSettings['talkKey']): void {
		this.set('talkKey', mode);
	}

	// The talk key went down: the button, Space or V.
	press(): void {
		if (!this.canTalk || !this.walkie) return;
		this.#key?.press();
	}

	// Keep the key down without holding it: a slide up the key, or a tap in toggle mode.
	latch(): void {
		if (!this.canTalk || !this.walkie) return;
		this.latched = true;
		this.#key?.press();
	}

	// Host Priority Break-In (D-4, P5B.2): take the floor from whoever holds it.
	breakIn(): void {
		if (!this.#room || !this.walkie) return;
		if (this.canTalk && this.#key) {
			this.latched = true;
			this.#key.breakIn();
		} else {
			this.#send?.({ type: 'floor.break_in', room: this.#room.id });
		}
	}

	// The key came up, or the page let it go.
	lift(): void {
		this.latched = false;
		this.#key?.lift();
	}

	toggleMute(ref: string): void {
		const muted = !this.isMuted(ref);
		this.#save({ mutes: withEntry(this.settings.mutes, ref, muted) });
		void this.#voice?.mute(ref, muted);
	}

	isMuted(ref: string): boolean {
		return this.settings.mutes[ref] ?? false;
	}

	setVolume(ref: string, volume: number): void {
		const value = clampVolume(volume);
		this.#save({ volumes: withEntry(this.settings.volumes, ref, value) });
		for (const person of this.#people) {
			if (person.publicRef === ref) this.#playback?.setVolume(person.peer, value);
		}
	}

	// What a member's row shows of their voice; null when this page is not in voice.
	member(member: p.RoomMember, mine: boolean): MemberVoice | null {
		if (!this.inVoice) return null;
		if (mine) {
			// As everyone else sees it: `talking` is having a microphone on (in a
			// Walkie-Talkie channel, whether or not the key is down), as `sending` is.
			const state = this.deafened
				? 'deafened'
				: this.mode === 'listen'
					? 'listening'
					: !this.walkie && this.selfMuted
						? 'muted'
						: 'talking';
			return { state, speaking: this.#mySpeaking, mutedByMe: false, quality: this.quality };
		}
		const person = this.#people.find(
			(one) => one.member === member.member && one.publicRef === member.ref
		);
		const mutedByMe = this.isMuted(member.ref);
		if (!person) return { state: 'out', speaking: false, mutedByMe, quality: null };
		const state = person.deafened
			? 'deafened'
			: person.muted
				? 'muted'
				: person.sending
					? 'talking'
					: 'listening';
		const speaking = !mutedByMe && !this.deafened && (this.#speaking[person.peer] ?? false);
		return { state, speaking, mutedByMe, quality: this.#peerQuality[person.peer] ?? null };
	}

	// Somebody else is heard speaking now.
	get receiving(): boolean {
		return !this.deafened && Object.values(this.#speaking).some(Boolean);
	}

	// Keys: Space or V held talks; D deafens; M mutes in a Call. Never while typing.
	keydown = (event: KeyboardEvent): void => {
		if (!this.inVoice || editable(event.target)) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const key = event.key.toLowerCase();
		if ((key === ' ' || key === 'v') && this.walkie) {
			event.preventDefault();
			if (!event.repeat) this.press();
			return;
		}
		if (event.repeat) return;
		if (key === 'd') {
			event.preventDefault();
			this.toggleDeafen();
		} else if (key === 'm' && !this.walkie) {
			event.preventDefault();
			this.toggleSelfMute();
		}
	};

	keyup = (event: KeyboardEvent): void => {
		const key = event.key.toLowerCase();
		if (key !== ' ' && key !== 'v') return;
		if (!editable(event.target) && this.walkie) event.preventDefault();
		if (!this.latched) this.#key?.lift();
	};

	// The page was hidden: the key goes up at once.
	hidden(): void {
		this.lift();
	}

	// The page is shown again: carry on, or say why not.
	async shown(): Promise<void> {
		if (!this.inVoice) return;
		await this.#playback?.resume();
		this.#syncPlayback();
		if (this.mode === 'talk' && this.#mic && !this.#mic.live) await this.#micEnded();
		if (this.needsGesture) this.notice = PAUSED_WHILE_HIDDEN;
	}

	// What a test or the page's diagnostics may read: never a key or a secret.
	diagnostics(): {
		phase: Phase;
		mode: 'talk' | 'listen';
		talk: TalkState;
		live: boolean;
		output: string | null;
		code: string[] | null;
		heard: { member: number | null; speaking: boolean }[];
		quality: Quality | null;
	} {
		return {
			phase: this.phase,
			mode: this.mode,
			talk: this.talk,
			live: this.live,
			output: this.#playback?.mode ?? null,
			code: this.code,
			heard: Object.values(this.#heard).map((heard) => ({
				member: this.#people.find((one) => one.peer === heard.peer)?.member ?? null,
				speaking: this.#speaking[heard.peer] ?? false
			})),
			quality: this.quality
		};
	}

	destroy(): void {
		this.#destroyed = true;
		this.#leaveVoice(false);
		if (this.#listening) {
			document.removeEventListener('visibilitychange', this.#visibility);
			window.removeEventListener('blur', this.#blur);
		}
	}

	#save(change: Partial<VoiceSettings>): void {
		this.settings = { ...this.settings, ...change };
		saveSettings(this.#deps.storage(), this.settings);
	}

	#earconSettings() {
		return { enabled: this.settings.earcons, volume: this.settings.earconVolume };
	}

	#cue(cue: Cue): void {
		if (!this.settings.earcons || this.deafened) return;
		const context = this.#playback?.context ?? null;
		if (!context) return;
		if (!this.#earcons) {
			this.#earcons = new Earcons(
				context,
				this.#earconSettings(),
				this.#playback?.mix ?? context.destination
			);
		}
		try {
			this.#earcons.play(cue);
		} catch (error) {
			this.#deps.log(`voice: earcon ${cue} did not play (${(error as Error)?.name})`);
		}
	}

	#floorChanged(floor: p.FloorState | null): void {
		this.floorEnds =
			floor && floor.holder !== null && floor.left_ms !== null ? Date.now() + floor.left_ms : null;
	}

	#sendingNow(): boolean {
		return (
			this.mode === 'talk' &&
			!this.deafened &&
			!this.strangers &&
			this.silencedUntil === null &&
			(this.walkie ? this.#keyed : !this.selfMuted)
		);
	}

	#status(): PeerStatus {
		return {
			muted: !this.walkie && this.selfMuted,
			deafened: this.deafened,
			...(this.mode === 'listen' ? { listening: true } : {})
		};
	}

	#mutedRefs(): string[] {
		return Object.entries(this.settings.mutes)
			.filter(([, muted]) => muted)
			.map(([ref]) => ref);
	}

	async #psk(room: string): Promise<RoomPsk | null> {
		const secret = this.#secret;
		if (secret.kind === 'link') return pskFromLink(room, secret.secret);
		if (secret.kind === 'passphrase') return pskFromPassphrase(room, secret.phrase);
		return null;
	}

	async #apply(): Promise<void> {
		this.#deps.audioFor(this.inVoice ? (this.mode === 'talk' ? 'talk' : 'listen') : 'out');
		const voice = this.#voice;
		if (!voice) return;
		await voice.setSending(this.#sendingNow());
		await voice.setStatus(this.#status());
	}

	#playbackStart(): void {
		if (!this.#playback) {
			const playback = this.#deps.playback({
				onspeaking: (key, speaking) => {
					this.#speaking = { ...this.#speaking, [key]: speaking };
				},
				stats: async (key) => {
					const heard = this.#heard[key];
					if (!heard) return null;
					for (const stat of (await heard.consumer.getStats()).values()) {
						if (stat.type === 'inbound-rtp') return stat;
					}
					return null;
				},
				log: (line) => this.#deps.log(line)
			});
			playback.onchange = () => this.#syncPlayback();
			this.#playback = playback;
		}
		this.#playback.start();
		this.#playback.setDeafened(this.deafened);
		this.#playback.setSpatial(this.settings.spatial);
		this.#syncPlayback();
		if (this.settings.output) void this.#playback.setOutput(this.settings.output);
	}

	#stopPlayback(): void {
		this.#playback?.close();
		this.#playback = null;
		this.#earcons = null;
	}

	#syncPlayback(): void {
		const playback = this.#playback;
		this.needsGesture = playback?.blocked ?? false;
		if (!this.needsGesture && this.notice === PAUSED_WHILE_HIDDEN) this.notice = null;
		// The system took the audio (a call): the key goes up, and with it the floor.
		if ((playback?.context?.state as string | undefined) === 'interrupted') this.lift();
		this.#mic?.meter(playback?.context ?? null);
	}

	async #openMic(): Promise<boolean> {
		this.micProblem = null;
		try {
			const mic = await this.#deps.openMic(this.settings);
			if (this.#destroyed || this.#room === null) {
				mic.close();
				return false;
			}
			this.#closeMic();
			this.#mic = mic;
			this.denoiseProblem = mic.denoiseProblem;
			mic.meter(this.#playback?.context ?? null);
			// The processing stopped: send the microphone as the browser gives it.
			mic.ontrack = (track) => {
				if (this.#mic !== mic) return;
				this.denoiseProblem = mic.denoiseProblem;
				mic.meter(this.#playback?.context ?? null);
				void this.#voice?.setTrack(track);
			};
			// The hardware track: the processing's own never ends.
			mic.raw.addEventListener('ended', () => {
				if (this.#mic === mic && !(typeof document !== 'undefined' && document.hidden)) {
					void this.#micEnded();
				}
			});
			// The system muted the capture (an iPhone taking a call): the key goes up.
			mic.raw.addEventListener('mute', () => {
				if (this.#mic === mic) this.lift();
			});
			this.mode = 'talk';
			return true;
		} catch (error) {
			this.mode = 'listen';
			const problem = error instanceof MicError ? error.problem : 'failed';
			this.#deps.log(`voice: no microphone (${problem})`);
			this.micProblem = explainMic(problem);
			return false;
		}
	}

	// The microphone again, with the settings as they are now.
	async #reopenMic(): Promise<void> {
		if (!(await this.#openMic())) {
			this.#closeMic();
			this.mode = 'listen';
			await this.#voice?.setTrack(null);
			await this.#apply();
			return;
		}
		await this.#voice?.setTrack(this.#mic!.track);
		await this.#apply();
	}

	async #micEnded(): Promise<void> {
		this.lift();
		this.notice = MIC_RETRYING;
		if (await this.#openMic()) {
			await this.#voice?.setTrack(this.#mic!.track);
			await this.#apply();
			this.notice = null;
			return;
		}
		// Forget the microphone first, so its close is not taken for another failure.
		this.#closeMic();
		this.mode = 'listen';
		await this.#voice?.setTrack(null);
		await this.#apply();
		this.notice = MIC_GONE;
		this.announcement = MIC_GONE;
	}

	#closeMic(): void {
		const mic = this.#mic;
		this.#mic = null;
		mic?.close();
		this.denoiseProblem = null;
		this.level = 0;
		this.#mySpeaking = false;
	}

	#closed(voice: VoiceRoom, code: number): void {
		if (this.#voice !== voice) return;
		this.#leaveVoice(false);
		const why = this.#deps.explain(code);
		if (why === null) {
			this.phase = 'out';
			return;
		}
		this.phase = 'failed';
		this.failure = why;
	}

	#leaveVoice(announce: boolean): void {
		this.#joining += 1;
		for (const timer of this.#timers) clearInterval(timer);
		this.#timers = [];
		this.latched = false;
		this.#key?.lift();
		this.#keyed = false;
		this.#voice?.close();
		this.#voice = null;
		this.#heard = {};
		this.#people = [];
		this.#speaking = {};
		this.#closeMic();
		this.#stopPlayback();
		this.code = null;
		this.group = null;
		this.strangers = false;
		this.silencedUntil = null;
		this.quality = null;
		this.telemetry = null;
		this.#peerLost = {};
		this.#peerQuality = {};
		this.needsGesture = false;
		this.#lost = null;
		this.#deps.audioFor('out');
		if (announce) this.announcement = 'You left voice.';
	}

	#epoch(epoch: Epoch): void {
		this.code = epoch.code;
		const unknown = epoch.members.strangers.map((one) => one.leaf);
		this.group = {
			epoch: epoch.epoch.toString(),
			leaf: epoch.leaf,
			leaves: epoch.roster.map(({ leaf, identity }) => ({
				leaf,
				ref: identity?.publicRef ?? null,
				member: identity?.member ?? null,
				stranger: unknown.includes(leaf)
			}))
		};
		const strangers = !epoch.members.ok;
		if (strangers !== this.strangers) {
			this.strangers = strangers;
			if (strangers) this.lift();
			void this.#apply();
		}
	}

	#hear(heard: Heard): void {
		this.#heard[heard.peer] = heard;
		const ref = heard.publicRef;
		this.#playback?.add(heard.peer, heard.track, ref ? this.volumeOf(ref) : 1, 0);
		this.#place();
	}

	volumeOf(ref: string): number {
		return this.settings.volumes[ref] ?? 1;
	}

	#unhear(heard: Heard): void {
		delete this.#heard[heard.peer];
		this.#playback?.remove(heard.peer);
		const rest = { ...this.#speaking };
		delete rest[heard.peer];
		this.#speaking = rest;
	}

	#changed(): void {
		const voice = this.#voice;
		if (!voice) return;
		this.#people = voice.people;
		const epoch = voice.epoch;
		if (epoch) this.#epoch(epoch);
		if (voice.silencedUntil !== this.silencedUntil) {
			this.silencedUntil = voice.silencedUntil;
			if (this.silencedUntil !== null) this.lift();
			this.announcement =
				this.silencedUntil === null
					? 'You can speak in voice again.'
					: 'Your speaking in voice is suspended for now. You can still listen.';
			void this.#apply();
		}
		this.#place();
	}

	// Each voice from its member's place in the room, left to right, at the volume given it.
	#place(): void {
		const members = (this.#room?.members ?? []).filter((one) => one.ref !== this.#ref);
		for (const person of this.#people) {
			if (!this.#playback?.has(person.peer)) continue;
			const at = members.findIndex((one) => one.member === person.member);
			this.#playback.setPan(person.peer, at < 0 ? 0 : panAt(at, members.length));
			this.#playback.setVolume(person.peer, this.volumeOf(person.publicRef));
		}
	}

	// The meter, this person's own ring and the connection's quality.
	#watch(): void {
		for (const timer of this.#timers) clearInterval(timer);
		this.#timers = [
			setInterval(() => {
				const level = this.#sendingNow() ? (this.#mic?.level() ?? null) : null;
				this.level = level === null ? 0 : segmentsOf(level);
				const speaking = level !== null && this.#gate.update(level, performance.now());
				if (speaking !== this.#mySpeaking) this.#mySpeaking = speaking;
			}, LEVEL_MS),
			setInterval(() => void this.#measure(), QUALITY_MS)
		];
	}

	async #measure(): Promise<void> {
		const voice = this.#voice;
		if (!voice) return;
		let rtt: number | null = null;
		let packets = 0;
		let lost = 0;
		let transport: Telemetry['transport'] = null;
		for (const one of [voice.transports.recv, voice.transports.send]) {
			if (!one) continue;
			const stats = await one.getStats().catch(() => null);
			for (const stat of stats?.values() ?? []) {
				if (stat.type === 'candidate-pair' && (stat.nominated || stat.selected)) {
					if (typeof stat.currentRoundTripTime === 'number') {
						rtt = Math.max(rtt ?? 0, stat.currentRoundTripTime);
					}
					const local = stat.localCandidateId ? stats?.get(stat.localCandidateId) : null;
					if (local?.protocol === 'udp' || local?.protocol === 'tcp') {
						transport ??= local.protocol;
					}
				}
				if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
					packets += stat.packetsReceived ?? 0;
					lost += stat.packetsLost ?? 0;
				}
			}
		}
		const before = this.#lost;
		this.#lost = { packets, lost };
		const got = before ? packets - before.packets : 0;
		const missed = before ? lost - before.lost : 0;
		const loss = got + missed > 0 ? missed / (got + missed) : 0;
		// Each voice heard, from its own consumer: the loss and jitter on its way here.
		const jitters: number[] = [];
		const peers: Record<string, Quality> = {};
		const counts: Record<string, { packets: number; lost: number }> = {};
		for (const [peer, heard] of Object.entries(this.#heard)) {
			const stats = await heard.consumer.getStats().catch(() => null);
			let inbound: { packetsReceived?: number; packetsLost?: number; jitter?: number } | null =
				null;
			for (const stat of stats?.values() ?? []) if (stat.type === 'inbound-rtp') inbound = stat;
			if (!inbound) continue;
			const now = { packets: inbound.packetsReceived ?? 0, lost: inbound.packetsLost ?? 0 };
			const was = this.#peerLost[peer];
			counts[peer] = now;
			const theirs = was ? now.packets - was.packets : 0;
			const gone = was ? now.lost - was.lost : 0;
			const jitter = typeof inbound.jitter === 'number' ? inbound.jitter : 0;
			if (typeof inbound.jitter === 'number') jitters.push(inbound.jitter);
			peers[peer] = qualityOf(rtt ?? 0, theirs + gone > 0 ? gone / (theirs + gone) : 0, jitter);
		}
		if (this.#voice !== voice) return;
		this.#peerLost = counts;
		this.#peerQuality = peers;
		const jitter = jitters.length ? Math.max(...jitters) : null;
		this.telemetry = {
			rtt: rtt === null ? null : Math.round(rtt * 1000),
			jitter: jitter === null ? null : Math.round(jitter * 1000),
			loss,
			transport,
			bitrate: bitrateOf(this.settings.preset, this.walkie ? 'walkie' : 'call')
		};
		if (rtt === null) {
			this.quality = null;
			return;
		}
		this.quality = qualityOf(rtt, loss);
	}

	#visibility = (): void => {
		if (document.hidden) this.hidden();
		else void this.shown();
	};

	// Even a latched key: someone looking at another window may not see they are on the air.
	#blur = (): void => this.lift();
}

// The room's members as the group's leaves name them.
function identities(room: p.RoomState): Identity[] {
	return room.members.map((one) => ({ publicRef: one.ref, member: one.member }));
}
