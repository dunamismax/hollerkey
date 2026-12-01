// Voice's settings away from a room (P3.4, /settings): as this browser keeps
// them for the next room, with the devices once the microphone check has
// been given a microphone. Ported from RiverMind Poker's StoredVoice.
import { Microphone } from '../voice/microphone.ts';
import { loadSettings, saveSettings, type VoiceSettings } from '../voice/settings.ts';
import type { Device } from './voice.svelte.ts';

function storage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export class StoredVoice {
	settings = $state<VoiceSettings>(loadSettings(storage()));
	inputs = $state.raw<Device[]>([]);
	outputs = $state.raw<Device[]>([]);
	denoiseProblem = $state<string | null>(null);

	get canChooseOutput(): boolean {
		return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
	}

	set<K extends keyof VoiceSettings>(name: K, value: VoiceSettings[K]): void {
		// Read again first: a room in another tab may have kept a volume since.
		this.settings = { ...loadSettings(storage()), [name]: value };
		saveSettings(storage(), this.settings);
	}

	async listDevices(): Promise<void> {
		const { inputs, outputs } = await Microphone.devices();
		const named = (one: MediaDeviceInfo): Device => ({ id: one.deviceId, label: one.label });
		this.inputs = inputs.map(named);
		this.outputs = outputs.map(named);
	}
}
