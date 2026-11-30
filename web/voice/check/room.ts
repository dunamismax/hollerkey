// The voice service's check page (`pnpm voice:check`, P1.5, ported from
// RiverMind Poker): one person in a room's voice on the real service
// (voice/server.ts), through the site's own pipeline: the microphone's
// processing (RNNoise and the noise gate, processing.ts), VoiceRoom (the MLS
// group over voice signalling v1, with the Room Secret's PSK when given, each
// epoch's keys in the worker, audio through mediasoup) and Playback (a gain,
// a panner and a speaking ring for each voice, and Chromium's loopback).
// `window.room` is what room.check.ts drives.
import type { Identity } from '../../src/lib/voice/group.ts';
import { Playback, type Output } from '../../src/lib/voice/playback.ts';
import { Processing } from '../../src/lib/voice/processing.ts';
import { pskFromLink } from '../../src/lib/voice/psk.ts';
import { VoiceRoom, type Heard as Stream } from '../../src/lib/voice/room.ts';
import type { Tally } from '../../src/lib/voice/sframe-transform.ts';

export type JoinOptions = {
	url: string;
	room: string;
	token: string;
	members: Identity[];
	// The Room Secret: a link secret of sixteen bytes of this value, or none.
	secret?: number;
	// A Web Audio tone of this frequency and level, or the engine's fake microphone.
	source: 'tone' | 'capture';
	freq: number;
	level?: number;
	// Off, the page makes no AudioContext and judges what it hears by WebRTC's statistics.
	webAudio: boolean;
	// The site's processing of the microphone (processing.ts): RNNoise, and the
	// noise gate at this sensitivity.
	denoise?: boolean;
	gate?: number;
	// The bitrate to send at (settings.ts, bitrateOf).
	bitrate?: number;
	// Play what is heard through the site's Playback, and where: by default
	// through the loopback in Chromium.
	playback?: boolean;
	loopback?: boolean;
	// Start Playback as in a browser with no Web Audio: each voice on its own element.
	noWebAudio?: boolean;
	muted?: string[];
	// Ask the test for each token (`window.voiceToken`), so the room can come
	// back by itself after the service restarts.
	refresh?: boolean;
	selfMuted?: boolean;
	deafened?: boolean;
	// Whether the microphone sends from the start: false is a walkie-talkie
	// with its key up.
	sending?: boolean;
	giveUpMs?: number;
	connectMs?: number;
	iceGiveUpMs?: number;
};

export type Heard = {
	leaf: number;
	publicRef: string | null;
	muted: boolean;
	packetsReceived: number;
	rms: number | null;
	peakHz: number | null;
	energy: number;
	totalSamplesReceived: number;
	concealedSamples: number;
	// What Playback does with this voice: its gain, its pan, whether its ring is lit.
	gain: number | null;
	pan: number | null;
	speaking: boolean;
};

export type RoomReport = {
	connected: boolean;
	leaf: number | null;
	epoch: number | null;
	code: string[];
	membersOk: boolean;
	handler: string;
	connection: { send: string | null; recv: string | null };
	path: { send: string | null; recv: string | null };
	transforms: Tally[];
	refused: string[];
	refusedCommits: number;
	heard: Heard[];
	silencedUntil: number | null;
	producing: boolean;
	// Whether the producer is paused, and the bitrate its sender is held to.
	paused: boolean | null;
	maxBitrate: number | null;
	iceRestarts: number;
	reconnects: number;
	closed: number | null;
	playback: Output | null;
	// What the processing does: whether RNNoise runs, and whether the gate is open.
	denoising: boolean;
	gateOpen: boolean | null;
	people: { member: number; sending: boolean; muted: boolean; deafened: boolean }[];
};

export type RoomCheck = {
	join(options: JoinOptions): Promise<void>;
	report(listenMs?: number): Promise<RoomReport>;
	members(members: Identity[]): void;
	mute(publicRef: string, muted: boolean): Promise<void>;
	setSending(sending: boolean): Promise<string | null>;
	setVolume(leaf: number, volume: number): void;
	setPan(leaf: number, pan: number): void;
	setSpatial(spatial: boolean): void;
	setSensitivity(sensitivity: number): void;
	setLevel(level: number): void;
	leave(): void;
};

declare global {
	interface Window {
		room: RoomCheck;
		voiceToken?: () => Promise<string>;
	}
}

const log = (line: string) => {
	document.querySelector('#log')!.append(`${line}\n`);
	console.log(line);
};

let room: VoiceRoom | null = null;
let processing: Processing | null = null;
let playback: Playback | null = null;
let toneGain: GainNode | null = null;
let reconnects = 0;
let closed: number | null = null;
let context: AudioContext | null = null;
const analysers = new Map<string, AnalyserNode>();
// Elements keep each remote track decoding; Chromium also feeds a remote
// track to Web Audio only while a media element holds it.
const elements = new Map<string, HTMLAudioElement>();
const keyOf = (stream: { leaf: number }) => `leaf-${stream.leaf}`;

async function track(options: JoinOptions): Promise<MediaStreamTrack> {
	let raw: MediaStreamTrack;
	if (options.source === 'capture') {
		const stream = await navigator.mediaDevices.getUserMedia({
			audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
		});
		raw = stream.getAudioTracks()[0];
	} else {
		const oscillator = new OscillatorNode(context!, { frequency: options.freq });
		toneGain = new GainNode(context!, { gain: options.level ?? 0.25 });
		const out = new MediaStreamAudioDestinationNode(context!);
		oscillator.connect(toneGain).connect(out);
		oscillator.start();
		raw = out.stream.getAudioTracks()[0];
	}
	if (!options.denoise && options.gate === undefined) return raw;
	processing = await Processing.start(raw, {
		denoise: options.denoise ?? false,
		gate: options.gate ?? null
	});
	return processing.track;
}

function heard(stream: Stream): void {
	const media = new MediaStream([stream.track]);
	const element = new Audio();
	element.muted = true;
	element.srcObject = media;
	void element.play().catch(() => {});
	elements.set(stream.peer, element);
	if (context) {
		const analyser = new AnalyserNode(context, { fftSize: 16384, smoothingTimeConstant: 0 });
		const silent = new GainNode(context, { gain: 0 });
		context.createMediaStreamSource(media).connect(analyser).connect(silent);
		silent.connect(context.destination);
		analysers.set(stream.peer, analyser);
	}
	playback?.add(keyOf(stream), stream.track);
	log(`hearing leaf ${stream.leaf}`);
}

function measure(analyser: AnalyserNode | undefined): {
	rms: number | null;
	peakHz: number | null;
} {
	if (!analyser || !context) return { rms: null, peakHz: null };
	const spectrum = new Float32Array(analyser.frequencyBinCount);
	analyser.getFloatFrequencyData(spectrum);
	const hzPerBin = context.sampleRate / analyser.fftSize;
	let peak = Math.ceil(100 / hzPerBin);
	for (let bin = peak; bin * hzPerBin < 4000; bin++) if (spectrum[bin] > spectrum[peak]) peak = bin;
	const wave = new Float32Array(analyser.fftSize);
	analyser.getFloatTimeDomainData(wave);
	const rms = Math.sqrt(wave.reduce((sum, sample) => sum + sample * sample, 0) / wave.length);
	return { rms, peakHz: peak * hzPerBin };
}

window.room = {
	async join(options) {
		if (options.webAudio) {
			context = new AudioContext();
			await context.resume();
		}
		if (options.playback) {
			playback = new Playback({
				loopback: options.loopback,
				log,
				stats: async (key) => {
					const stream = room?.heard.find((one) => keyOf(one) === key);
					if (!stream) return null;
					return (
						[...(await stream.consumer.getStats()).values()].find(
							(stat) => stat.type === 'inbound-rtp'
						) ?? null
					);
				}
			});
			// As the click that joins voice would.
			const given = window.AudioContext;
			if (options.noWebAudio) Object.assign(window, { AudioContext: undefined });
			try {
				playback.start();
			} finally {
				Object.assign(window, { AudioContext: given });
			}
		}
		const psk =
			options.secret === undefined
				? null
				: await pskFromLink(options.room, new Uint8Array(16).fill(options.secret));
		room = await VoiceRoom.join({
			url: options.url,
			room: options.room,
			token: options.refresh ? () => window.voiceToken!() : options.token,
			psk,
			members: options.members,
			muted: options.muted,
			sending: options.sending ?? (!options.selfMuted && !options.deafened),
			status: { muted: options.selfMuted ?? false, deafened: options.deafened ?? false },
			deafened: options.deafened ?? false,
			bitrate: options.bitrate,
			giveUpMs: options.giveUpMs,
			connectMs: options.connectMs,
			iceGiveUpMs: options.iceGiveUpMs,
			track: await track(options),
			onheard: heard,
			onended: (stream) => {
				analysers.delete(stream.peer);
				elements.get(stream.peer)?.pause();
				elements.delete(stream.peer);
				playback?.remove(keyOf(stream));
			},
			onclose: (code) => {
				closed = code;
				document.body.setAttribute('data-closed', String(code));
			},
			onreconnecting: (code) => log(`lost the voice service (${code}); coming back`),
			onreconnected: () => {
				reconnects += 1;
				log('back in voice');
			},
			log
		});
		log(`joined as leaf ${room.leaf} with ${room.handler}`);
	},
	async report(listenMs = 0) {
		const now = room!;
		// The loudest of several looks: a fake capture device beeps rather than hums.
		const best = new Map<string, { rms: number | null; peakHz: number | null }>();
		const until = performance.now() + listenMs;
		do {
			for (const [peer, analyser] of analysers) {
				const one = measure(analyser);
				if ((one.rms ?? 0) >= (best.get(peer)?.rms ?? -1)) best.set(peer, one);
			}
			if (listenMs) await new Promise((resolve) => setTimeout(resolve, 100));
		} while (performance.now() < until);
		const heard: Heard[] = [];
		for (const stream of now.heard) {
			const inbound = [...(await stream.consumer.getStats()).values()].find(
				(stat) => stat.type === 'inbound-rtp'
			);
			heard.push({
				leaf: stream.leaf,
				publicRef: stream.publicRef,
				muted: stream.muted,
				packetsReceived: inbound?.packetsReceived ?? 0,
				...(best.get(stream.peer) ?? { rms: null, peakHz: null }),
				energy: inbound?.totalAudioEnergy ?? 0,
				totalSamplesReceived: inbound?.totalSamplesReceived ?? 0,
				concealedSamples: inbound?.concealedSamples ?? 0,
				gain: playback?.gainOf(keyOf(stream)) ?? null,
				pan: playback?.panOf(keyOf(stream)) ?? null,
				speaking: playback?.speaking(keyOf(stream)) ?? false
			});
		}
		const { send, recv } = now.transports;
		const pathOf = async (transport: typeof send) => {
			if (!transport) return null;
			const stats = [...(await transport.getStats()).values()];
			const pair = stats.find(
				(stat) => stat.type === 'candidate-pair' && (stat.nominated || stat.selected)
			);
			const remote = stats.find((stat) => stat.id === pair?.remoteCandidateId);
			return remote ? `${remote.protocol} ${remote.address ?? remote.ip}:${remote.port}` : null;
		};
		const producer = now.producer && !now.producer.closed ? now.producer : null;
		const encodings = producer?.rtpSender?.getParameters().encodings ?? [];
		return {
			connected: now.connected,
			leaf: now.leaf,
			epoch: now.epoch ? Number(now.epoch.epoch) : null,
			code: now.epoch?.code ?? [],
			membersOk: now.epoch?.members.ok ?? false,
			handler: now.handler,
			connection: { send: send?.connectionState ?? null, recv: recv?.connectionState ?? null },
			path: { send: await pathOf(send), recv: await pathOf(recv) },
			transforms: await now.tallies(),
			refused: now.refused,
			refusedCommits: now.refusedCommits,
			heard: heard.sort((a, b) => a.leaf - b.leaf),
			silencedUntil: now.silencedUntil,
			producing: producer !== null,
			paused: producer?.paused ?? null,
			maxBitrate: encodings[0]?.maxBitrate ?? null,
			iceRestarts: now.iceRestarts,
			reconnects,
			closed,
			playback: playback?.mode ?? null,
			denoising: processing?.denoising ?? false,
			gateOpen: processing?.gate ? processing.gate.open : null,
			people: now.people
				.map(({ member, sending, muted, deafened }) => ({ member, sending, muted, deafened }))
				.sort((a, b) => a.member - b.member)
		};
	},
	members(members) {
		room?.members(members);
	},
	mute(publicRef, muted) {
		return room!.mute(publicRef, muted);
	},
	setSending(sending) {
		return room!.setSending(sending).then(
			() => null,
			(error: Error) => error.message
		);
	},
	setVolume(leaf, volume) {
		playback!.setVolume(`leaf-${leaf}`, volume);
	},
	setPan(leaf, pan) {
		playback!.setPan(`leaf-${leaf}`, pan);
	},
	setSpatial(spatial) {
		playback!.setSpatial(spatial);
	},
	setSensitivity(sensitivity) {
		processing?.gate?.setSensitivity(sensitivity);
	},
	setLevel(level) {
		if (toneGain) toneGain.gain.value = level;
	},
	leave() {
		room?.close();
	}
};

// A click on the page is the gesture a person's click to join would be: it
// lets playback start where autoplay rules held it back.
document.addEventListener('click', () => void playback?.resume());

document.body.setAttribute('data-room', 'ready');
