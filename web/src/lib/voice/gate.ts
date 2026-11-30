// The noise gate's place on a page (P1.5): its numbers, and its node.
// gate.worklet.js is the processor itself; microphone.ts puts it after RNNoise
// on the microphone's way to the encoder.
import gateUrl from './gate.worklet.js?url';

export const GATE_PROCESSOR = 'hollerkey-gate';
// How long the gate stays open after the level last passed the threshold, so
// it does not close between words; how fast it opens; how gently it closes.
export const GATE_HOLD_MS = 250;
export const GATE_ATTACK_MS = 3;
export const GATE_RELEASE_MS = 80;
// The threshold runs from -30 dBFS at sensitivity 0 (only a near voice opens
// it) to -70 dBFS at 1 (almost anything does). The middle, -50 dBFS, is
// well under speech at a headset or a laptop and over a quiet room.
const LOUDEST_DB = -30;
const SPAN_DB = 40;

// The gate's threshold, as a block's root mean square, for a sensitivity.
export function thresholdOf(sensitivity: number): number {
	const clamped = Number.isFinite(sensitivity) ? Math.min(1, Math.max(0, sensitivity)) : 0.5;
	return 10 ** ((LOUDEST_DB - SPAN_DB * clamped) / 20);
}

export class GateNode {
	readonly node: AudioWorkletNode;
	// Whether the gate lets the microphone through now.
	open = false;
	onchange: ((open: boolean) => void) | null = null;

	private constructor(node: AudioWorkletNode) {
		this.node = node;
		node.port.onmessage = ({ data }: MessageEvent<{ open?: boolean }>) => {
			if (typeof data?.open !== 'boolean') return;
			this.open = data.open;
			this.onchange?.(data.open);
		};
	}

	// Add the processor to a context, and make the node: one channel in and out.
	static async create(
		context: BaseAudioContext & { audioWorklet: AudioWorklet },
		sensitivity: number
	): Promise<GateNode> {
		await context.audioWorklet.addModule(gateUrl);
		const node = new AudioWorkletNode(context, GATE_PROCESSOR, {
			numberOfInputs: 1,
			numberOfOutputs: 1,
			outputChannelCount: [1],
			channelCount: 1,
			channelCountMode: 'explicit',
			channelInterpretation: 'speakers',
			processorOptions: {
				threshold: thresholdOf(sensitivity),
				holdMs: GATE_HOLD_MS,
				attackMs: GATE_ATTACK_MS,
				releaseMs: GATE_RELEASE_MS
			}
		});
		return new GateNode(node);
	}

	setSensitivity(sensitivity: number): void {
		this.node.port.postMessage({ threshold: thresholdOf(sensitivity) });
	}

	close(): void {
		this.node.port.onmessage = null;
		this.node.disconnect();
	}
}
