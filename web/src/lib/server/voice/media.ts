// The voice service's media server (P1.4): a pool of mediasoup workers, each
// with one WebRtcServer, which carries the audio of that worker's rooms on one
// UDP port and the same port on TCP (ICE-lite). Each room is a Router, pinned
// for its life to the worker carrying the fewest rooms when it opened.
// docs/voice.md says why.
//
// A WebRtcServer belongs to one worker, so N workers listen on N ports: worker
// n on `port + n` (Q-14). hollerkey.com runs one worker on 3479, the one port
// forwarded to it, until the owner forwards more; a self-hoster who opens a
// range gets the pool. With port 0 (tests), each socket takes a free port.
//
// A worker that dies takes its own rooms with it, and only those: the service
// sends their people away to come back (1012), and another worker takes the
// same port. A worker that keeps dying is given up, and when every worker is
// given up the service stops for systemd to start it again.
import { availableParallelism } from 'node:os';
import { createWorker, setLogEventListeners, type types as ms } from 'mediasoup';
import { redact, type Log } from './log.ts';

// The RTP header extension that would tell the server who is speaking. A Router
// always offers it: the service leaves it out of what it gives a client, and
// refuses a producer that names it.
export const AUDIO_LEVEL_URI = 'urn:ietf:params:rtp-hdrext:ssrc-audio-level';

// Opus as docs/voice.md sets it. Bitrate, DTX and the frame length are each
// sender's (mediasoup-client's codec options); in-band FEC is asked of every
// sender, so it follows the listener losing the most.
export const MEDIA_CODECS: ms.RouterRtpCodecCapability[] = [
	{
		kind: 'audio',
		mimeType: 'audio/opus',
		preferredPayloadType: 111,
		clockRate: 48000,
		channels: 2,
		parameters: { useinbandfec: 1 }
	}
];

// The workers the service starts when it is not told: one a core, at most four.
export const defaultWorkers = (): number => Math.min(availableParallelism(), 4);

export type MediaOptions = {
	// Where each WebRtcServer listens: its port, on each address, for UDP and TCP.
	listenIps: string[];
	// Worker n listens on `port + n`; 0 picks a free port for each socket
	// (tests). The live service uses 3479.
	port: number;
	// How many workers (VOICE_WORKERS): defaultWorkers() when not given.
	workers?: number;
	// The public address put in ICE candidates, or null to announce the listening addresses.
	announced: string | null;
	workerBin?: string;
	log: Log;
};

// A worker that dies is started again here. One that dies more than this
// many times within the window is given up.
export const MAX_DEATHS = 3;
export const DEATHS_WINDOW_MS = 60_000;

// One worker of the pool and its WebRtcServer, under a number that stays when
// the worker is replaced: its rooms' transports are made on whichever server
// the slot has now.
export class Slot {
	readonly index: number;
	worker!: ms.Worker;
	server!: ms.WebRtcServer;
	// The rooms open on this worker.
	rooms = 0;
	deaths: number[] = [];
	// Settled while a worker is up; pending while one that died is started again.
	ready: Promise<void> = Promise.resolve();
	// Died too often, or could not be started again: no new rooms come here.
	retired = false;

	constructor(index: number) {
		this.index = index;
	}

	get alive(): boolean {
		return !this.retired && !this.worker.died && !this.worker.closed;
	}
}

// A room's Router and the slot it lives on.
export type Placed = { router: ms.Router; slot: Slot };

export class Media {
	#options: MediaOptions;
	#slots: Slot[];
	#announced: string | null;
	#closed = false;
	// Told when the WebRtcServers started again and every transport closed.
	onreset: () => void = () => {};
	// Told when a worker died: every Router, transport and stream on it went
	// with it. Another worker is being started.
	ondied: (slot: Slot) => void = () => {};
	// Told when no worker is left that can carry audio.
	onfailed: () => void = () => {};

	private constructor(options: MediaOptions, slots: Slot[]) {
		this.#options = options;
		this.#slots = slots;
		this.#announced = options.announced;
		for (const slot of slots) this.#watch(slot);
	}

	static async start(options: MediaOptions): Promise<Media> {
		const count = options.workers ?? defaultWorkers();
		if (!Number.isInteger(count) || count < 1) throw new Error('the pool needs a worker or more');
		// mediasoup's own warnings and errors, through the service's log and its redaction.
		setLogEventListeners({
			onwarn: (namespace, line) => options.log(`mediasoup ${namespace}: ${line}`),
			onerror: (namespace, line, error) =>
				options.log(`mediasoup ${namespace}: ${line}${error ? `: ${error.message}` : ''}`)
		});
		const slots: Slot[] = [];
		try {
			for (let index = 0; index < count; index += 1) {
				const slot = new Slot(index);
				slots.push(slot);
				slot.worker = await Media.#worker(options);
				slot.server = await Media.#listen(slot, options, options.announced);
			}
		} catch (error) {
			for (const slot of slots) slot.worker?.close();
			throw error;
		}
		return new Media(options, slots);
	}

	static #worker(options: MediaOptions): Promise<ms.Worker> {
		return createWorker({ logLevel: 'warn', workerBin: options.workerBin });
	}

	static #listen(
		slot: Slot,
		options: MediaOptions,
		announced: string | null
	): Promise<ms.WebRtcServer> {
		return slot.worker.createWebRtcServer({
			listenInfos: options.listenIps.flatMap((ip) =>
				(['udp', 'tcp'] as const).map((protocol) => ({
					protocol,
					ip,
					announcedAddress: announced ?? undefined,
					...(options.port ? { port: options.port + slot.index } : {})
				}))
			)
		});
	}

	// A worker that dies takes its rooms' audio with it. The service is told at
	// once, so it can send those people away to come back, and another worker
	// takes the same port: a client that comes back finds it, or waits for it.
	#watch(slot: Slot): void {
		const worker = slot.worker;
		worker.on('died', (error) => {
			if (this.#closed || worker !== slot.worker) return;
			const log = this.#options.log;
			log(`media worker ${slot.index} died: ${redact(error.message)}`);
			slot.rooms = 0;
			this.ondied(slot);
			const now = Date.now();
			slot.deaths = [...slot.deaths.filter((at) => now - at < DEATHS_WINDOW_MS), now];
			if (slot.deaths.length > MAX_DEATHS) {
				log(`media worker ${slot.index} died ${slot.deaths.length} times in a minute: giving up`);
				this.#retire(slot);
				return;
			}
			slot.ready = this.#again(slot).catch((failure: unknown) => {
				const why = failure instanceof Error ? failure.message : String(failure);
				log(`media worker ${slot.index} could not be started again: ${redact(why)}`);
				this.#retire(slot);
			});
		});
	}

	#retire(slot: Slot): void {
		slot.retired = true;
		if (this.#slots.every((one) => one.retired)) this.onfailed();
	}

	async #again(slot: Slot): Promise<void> {
		const worker = await Media.#worker(this.#options);
		if (this.#closed) {
			worker.close();
			return;
		}
		slot.worker = worker;
		slot.server = await Media.#listen(slot, this.#options, this.#announced);
		this.#watch(slot);
		this.#options.log(`media worker ${slot.index} started again`);
	}

	get slots(): readonly Slot[] {
		return this.#slots;
	}

	get announced(): string | null {
		return this.#announced;
	}

	// How many workers can carry audio now, of how many.
	get workers(): { alive: number; total: number } {
		return { alive: this.#slots.filter((slot) => slot.alive).length, total: this.#slots.length };
	}

	// Whether a new room can open: some worker is up, or is being started again.
	get alive(): boolean {
		return this.#slots.some((slot) => !slot.retired);
	}

	// A Router for a new room, on the worker carrying the fewest rooms. A worker
	// being started again is waited for only when no other is up.
	async createRouter(): Promise<Placed> {
		const open = this.#slots.filter((slot) => !slot.retired);
		if (open.length === 0) throw new Error('no media worker can carry audio');
		const up = open.filter((slot) => slot.alive);
		const slot = (up.length ? up : open).reduce((best, one) =>
			one.rooms < best.rooms ? one : best
		);
		slot.rooms += 1;
		try {
			await slot.ready;
			if (!slot.alive) throw new Error('the media worker is gone');
			const worker = slot.worker;
			const router = await worker.createRouter({ mediaCodecs: MEDIA_CODECS });
			router.observer.once('close', () => {
				if (slot.worker === worker) slot.rooms = Math.max(0, slot.rooms - 1);
			});
			return { router, slot };
		} catch (error) {
			slot.rooms = Math.max(0, slot.rooms - 1);
			throw error;
		}
	}

	// The public address changed: candidates already given out name the old one,
	// so every server starts again under the new one, which closes every
	// transport. Rooms and their groups stand; clients make their transports again.
	async announce(address: string | null): Promise<void> {
		if (address === this.#announced) return;
		this.#announced = address;
		for (const slot of this.#slots) {
			await slot.ready;
			if (!slot.alive) continue;
			slot.server.close();
			slot.server = await Media.#listen(slot, this.#options, address);
		}
		this.onreset();
	}

	// The ports the servers listen on, by protocol, worker by worker.
	async ports(): Promise<{ udp: number[]; tcp: number[] }> {
		const ports = { udp: [] as number[], tcp: [] as number[] };
		for (const slot of this.#slots) {
			if (!slot.alive) continue;
			const dump = await slot.server.dump();
			ports.udp.push(...dump.udpSockets.map(({ port }) => port));
			ports.tcp.push(...dump.tcpServers.map(({ port }) => port));
		}
		return ports;
	}

	close(): void {
		this.#closed = true;
		for (const slot of this.#slots) slot.worker.close();
	}
}
