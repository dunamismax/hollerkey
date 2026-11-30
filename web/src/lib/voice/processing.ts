// What a page does to the microphone before it is encoded and sealed (P1.5):
// RNNoise (denoise.ts), then the noise gate (gate.ts), on one AudioContext of
// their own at 48 kHz, RNNoise's rate. Either may be left out. The output is
// a mono track for the producer, and a node to measure it on.
//
// RNNoise is loaded only when asked for: the library defines its node on
// import. A browser that cannot run it keeps the gate alone if one was asked
// for, and says so (`denoising` is false).
import { GateNode } from './gate.ts';

export const PROCESSING_RATE = 48000;

export type ProcessingOptions = {
	denoise: boolean;
	// The gate's sensitivity (settings.ts), or null for no gate.
	gate: number | null;
};

export class Processing {
	readonly context: AudioContext;
	// What the page sends.
	readonly track: MediaStreamTrack;
	// The last node before what is sent, for the meter.
	readonly output: AudioNode;
	readonly denoising: boolean;
	readonly gate: GateNode | null;
	#close: () => void;

	private constructor(parts: {
		context: AudioContext;
		track: MediaStreamTrack;
		output: AudioNode;
		denoising: boolean;
		gate: GateNode | null;
		close: () => void;
	}) {
		this.context = parts.context;
		this.track = parts.track;
		this.output = parts.output;
		this.denoising = parts.denoising;
		this.gate = parts.gate;
		this.#close = parts.close;
	}

	// Put the chosen processing after `input`. Throws where the browser can run
	// none of it.
	static async start(input: MediaStreamTrack, options: ProcessingOptions): Promise<Processing> {
		if (typeof AudioWorkletNode === 'undefined') throw new Error('no AudioWorklet');
		const context = new AudioContext({ sampleRate: PROCESSING_RATE, latencyHint: 'interactive' });
		const closers: (() => void)[] = [];
		try {
			const source = context.createMediaStreamSource(new MediaStream([input]));
			closers.push(() => source.disconnect());
			let last: AudioNode = source;
			let denoising = false;
			if (options.denoise) {
				try {
					if (typeof WebAssembly === 'undefined') throw new Error('no WebAssembly');
					const { rnnoiseNode } = await import('./denoise.ts');
					const node = await rnnoiseNode(context);
					last.connect(node);
					last = node;
					denoising = true;
					closers.push(() => {
						node.disconnect();
						node.destroy();
					});
				} catch (error) {
					if (options.gate === null) throw error;
				}
			}
			let gate: GateNode | null = null;
			if (options.gate !== null) {
				gate = await GateNode.create(context, options.gate);
				last.connect(gate.node);
				last = gate.node;
				const made = gate;
				closers.push(() => made.close());
			}
			const out = new MediaStreamAudioDestinationNode(context, {
				channelCount: 1,
				channelCountMode: 'explicit'
			});
			last.connect(out);
			void context.resume().catch(() => {});
			const track = out.stream.getAudioTracks()[0];
			return new Processing({
				context,
				track,
				output: last,
				denoising,
				gate,
				close: () => {
					for (const close of closers) close();
					track.stop();
					void context.close().catch(() => {});
				}
			});
		} catch (error) {
			for (const close of closers) {
				try {
					close();
				} catch {
					// Already apart.
				}
			}
			void context.close().catch(() => {});
			throw error;
		}
	}

	close(): void {
		this.#close();
	}
}
