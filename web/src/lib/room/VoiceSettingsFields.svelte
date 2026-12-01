<script lang="ts" module>
	import type { VoiceSettings } from '#lib/voice/settings.ts';

	/** Whatever holds the settings: a room's voice (applied at once), or the stored settings alone. */
	export type VoiceSettingsHost = {
		settings: VoiceSettings;
		set<K extends keyof VoiceSettings>(name: K, value: VoiceSettings[K]): void;
		inputs?: { id: string; label: string }[];
		outputs?: { id: string; label: string }[];
		canChooseOutput?: boolean;
		denoiseProblem?: string | null;
	};
</script>

<script lang="ts">
	// Voice's settings (P3.4, ported from RiverMind Poker's): the microphone and
	// the speakers, the microphone's processing (the browser's own and RNNoise),
	// the noise gate and its sensitivity, the Opus quality, each voice from its
	// place, the radio beeps and their volume, and how the talk key works. On
	// /settings, where they are the stored settings, and in a room's drawer,
	// where each change applies at once. Nothing here leaves the browser.
	import { PRESETS, bitrateOf, type Preset } from '#lib/voice/settings.ts';

	let { voice, onBeep }: { voice: VoiceSettingsHost; onBeep?: () => void } = $props();

	const PRESET_NAMES: Record<Preset, string> = {
		low: 'Low',
		standard: 'Standard',
		studio: 'Studio'
	};
	const kbps = (bits: number) => `${bits / 1000} kbps`;
	/** What a preset sends, in a channel and in a call. */
	const presetText = (preset: Preset) => {
		const walkie = bitrateOf(preset, 'walkie');
		const call = bitrateOf(preset, 'call');
		return walkie === call
			? `${PRESET_NAMES[preset]}: ${kbps(call)}`
			: `${PRESET_NAMES[preset]}: ${kbps(walkie)} in a channel, ${kbps(call)} in a call`;
	};

	const box = 'size-6 flex-none accent-amber';
	const row = 'flex items-center gap-3 text-s text-paper';

	function select(event: Event): string | null {
		const value = (event.currentTarget as HTMLSelectElement).value;
		return value === '' ? null : value;
	}
</script>

<div class="flex flex-col gap-4" data-testid="voice-settings">
	{#if voice.inputs?.length}
		<label class="flex flex-col gap-1 text-s text-mist">
			Microphone
			<select
				class="ui-field"
				value={voice.settings.input ?? ''}
				onchange={(e) => voice.set('input', select(e))}
				data-testid="setting-input"
			>
				<option value="">The browser’s default</option>
				{#each voice.inputs ?? [] as input (input.id)}
					<option value={input.id}>{input.label}</option>
				{/each}
			</select>
		</label>
	{/if}
	{#if voice.canChooseOutput && voice.outputs?.length}
		<label class="flex flex-col gap-1 text-s text-mist">
			Speakers
			<select
				class="ui-field"
				value={voice.settings.output ?? ''}
				onchange={(e) => voice.set('output', select(e))}
				data-testid="setting-output"
			>
				<option value="">The browser’s default</option>
				{#each voice.outputs ?? [] as output (output.id)}
					<option value={output.id}>{output.label}</option>
				{/each}
			</select>
		</label>
	{/if}

	<fieldset class="flex flex-col gap-2">
		<legend class="mb-2 text-xs tracking-[0.15em] text-mist uppercase">
			The microphone’s processing
		</legend>
		<label class={row}>
			<input
				type="checkbox"
				class={box}
				checked={voice.settings.echoCancellation}
				onchange={(e) => voice.set('echoCancellation', e.currentTarget.checked)}
			/>
			Echo cancellation
		</label>
		<label class={row}>
			<input
				type="checkbox"
				class={box}
				checked={voice.settings.noiseSuppression}
				onchange={(e) => voice.set('noiseSuppression', e.currentTarget.checked)}
			/>
			The browser’s noise suppression
		</label>
		<label class={row}>
			<input
				type="checkbox"
				class={box}
				checked={voice.settings.autoGainControl}
				onchange={(e) => voice.set('autoGainControl', e.currentTarget.checked)}
			/>
			Automatic gain
		</label>
		<label class={row}>
			<input
				type="checkbox"
				class={box}
				checked={voice.settings.denoise}
				onchange={(e) => voice.set('denoise', e.currentTarget.checked)}
				data-testid="setting-denoise"
			/>
			Stronger noise suppression (RNNoise)
		</label>
		{#if voice.settings.denoise && voice.denoiseProblem}
			<p class="text-s text-amber" role="status">{voice.denoiseProblem}</p>
		{/if}
		<label class={row}>
			<input
				type="checkbox"
				class={box}
				checked={voice.settings.gate}
				onchange={(e) => voice.set('gate', e.currentTarget.checked)}
				data-testid="setting-gate"
			/>
			Send only when I speak (noise gate)
		</label>
		<label class="flex flex-col gap-1 text-s text-mist">
			<span>
				Gate sensitivity: <span class="text-paper" data-testid="setting-sensitivity-value">
					{Math.round(voice.settings.sensitivity * 100)}%
				</span>
			</span>
			<input
				class="ui-range"
				type="range"
				min="0"
				max="100"
				step="5"
				disabled={!voice.settings.gate}
				value={Math.round(voice.settings.sensitivity * 100)}
				oninput={(e) => voice.set('sensitivity', Number(e.currentTarget.value) / 100)}
				data-testid="setting-sensitivity"
			/>
			<span class="text-xs">Higher opens the gate for quieter sounds.</span>
		</label>
	</fieldset>

	<label class="flex flex-col gap-1 text-s text-mist">
		Quality (Opus)
		<select
			class="ui-field"
			value={voice.settings.preset}
			onchange={(e) => voice.set('preset', e.currentTarget.value as Preset)}
			data-testid="setting-preset"
		>
			{#each PRESETS as preset (preset)}
				<option value={preset}>{presetText(preset)}</option>
			{/each}
		</select>
	</label>

	<label class={row}>
		<input
			type="checkbox"
			class={box}
			checked={voice.settings.spatial}
			onchange={(e) => voice.set('spatial', e.currentTarget.checked)}
			data-testid="setting-spatial"
		/>
		Spatial audio: each voice from its place in the room, left to right
	</label>

	<fieldset class="flex flex-col gap-2">
		<legend class="mb-2 text-xs tracking-[0.15em] text-mist uppercase">Radio beeps</legend>
		<label class={row}>
			<input
				type="checkbox"
				class={box}
				checked={voice.settings.earcons}
				onchange={(e) => voice.set('earcons', e.currentTarget.checked)}
				data-testid="setting-earcons"
			/>
			Key clicks, Roger Beeps, busy tones and chimes
		</label>
		<label class="flex flex-col gap-1 text-s text-mist">
			<span>
				Beep volume: <span class="text-paper" data-testid="setting-earcon-volume-value">
					{Math.round(voice.settings.earconVolume * 100)}%
				</span>
			</span>
			<input
				class="ui-range"
				type="range"
				min="0"
				max="100"
				step="5"
				disabled={!voice.settings.earcons}
				value={Math.round(voice.settings.earconVolume * 100)}
				oninput={(e) => voice.set('earconVolume', Number(e.currentTarget.value) / 100)}
				data-testid="setting-earcon-volume"
			/>
		</label>
		{#if onBeep}
			<button
				class="ui-btn small self-start"
				type="button"
				disabled={!voice.settings.earcons}
				onclick={onBeep}
				data-testid="setting-beep"
			>
				Play a Roger Beep
			</button>
		{/if}
		<p class="text-xs text-mist">Made on this device: no sound is ever sent to anyone.</p>
	</fieldset>

	<fieldset class="flex flex-col gap-2">
		<legend class="mb-2 text-xs tracking-[0.15em] text-mist uppercase">The talk key</legend>
		<div class="flex flex-wrap gap-2">
			<button
				class="ui-btn choice small"
				type="button"
				aria-pressed={voice.settings.talkKey === 'hold'}
				onclick={() => voice.set('talkKey', 'hold')}
				data-testid="setting-hold"
			>
				Hold to talk
			</button>
			<button
				class="ui-btn choice small"
				type="button"
				aria-pressed={voice.settings.talkKey === 'toggle'}
				onclick={() => voice.set('talkKey', 'toggle')}
				data-testid="setting-toggle"
			>
				Tap on, tap off
			</button>
		</div>
		<p class="text-xs text-mist">
			{voice.settings.talkKey === 'hold'
				? 'Hold the key to talk; slide up the key to latch it down.'
				: 'One tap starts talking, the next stops.'}
		</p>
	</fieldset>
</div>
