// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- see the next line.
// @ts-nocheck: an AudioWorklet script, whose globals TypeScript's DOM library lacks.
// The noise gate (P1.5, D-4): voice activity detection on the microphone, in
// an AudioWorklet between the microphone (after RNNoise, when it runs) and
// what the page encodes and seals. While the level stays under the threshold
// it passes silence, which Opus's DTX then sends as almost nothing. It opens
// within a block (128 samples, under 3 ms) once the level passes the
// threshold, stays open for `holdMs` after the level last did so (or kept
// above half of it, between words), and then fades out over `releaseMs`.
//
// A plain script, with no imports: the page loads it as a worklet module of
// its own (gate.ts), a same-origin file the site's CSP allows. Its numbers
// are gate.ts's; gate.spec.ts runs this file under Node.

const RMS_FLOOR = 1e-9;

class HollerKeyGate extends AudioWorkletProcessor {
	constructor(options) {
		super();
		const given = (options && options.processorOptions) || {};
		this.threshold = typeof given.threshold === 'number' ? given.threshold : 0.00316;
		this.holdSamples = Math.round(((given.holdMs ?? 250) / 1000) * sampleRate);
		this.attackStep = 1 / Math.max(1, ((given.attackMs ?? 3) / 1000) * sampleRate);
		this.releaseStep = 1 / Math.max(1, ((given.releaseMs ?? 80) / 1000) * sampleRate);
		this.gain = 0;
		this.held = 0;
		this.open = false;
		this.port.onmessage = ({ data }) => {
			if (data && typeof data.threshold === 'number' && data.threshold > 0) {
				this.threshold = data.threshold;
			}
		};
	}

	process(inputs, outputs) {
		const input = inputs[0] && inputs[0][0];
		const output = outputs[0];
		const length = output[0] ? output[0].length : 128;
		let sum = 0;
		if (input) for (let at = 0; at < input.length; at += 1) sum += input[at] * input[at];
		const level = input && input.length ? Math.sqrt(sum / input.length) : 0;
		if (level >= this.threshold) this.held = this.holdSamples;
		else if (this.held > 0 && level >= this.threshold / 2 && level > RMS_FLOOR) {
			this.held = Math.max(this.held - length, Math.min(this.held, this.holdSamples / 2));
		} else this.held = Math.max(0, this.held - length);
		const target = this.held > 0 ? 1 : 0;
		for (const channel of output) {
			let gain = this.gain;
			for (let at = 0; at < channel.length; at += 1) {
				if (gain < target) gain = Math.min(target, gain + this.attackStep);
				else if (gain > target) gain = Math.max(target, gain - this.releaseStep);
				channel[at] = input ? input[at] * gain : 0;
			}
			if (channel === output[output.length - 1]) this.gain = gain;
		}
		const open = target === 1;
		if (open !== this.open) {
			this.open = open;
			this.port.postMessage({ open });
		}
		return true;
	}
}

registerProcessor('hollerkey-gate', HollerKeyGate);
