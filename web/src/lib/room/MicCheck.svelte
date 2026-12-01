<script lang="ts">
	// The microphone check on /settings (P3.4): the microphone as the settings
	// process it, on a meter, and, with headphones on, heard back through the
	// chosen speakers. Everything stays on this device: nothing is sent, and
	// the check stops when it is stopped or the page goes.
	import { onDestroy } from 'svelte';
	import type { StoredVoice } from '#lib/room/stored-voice.svelte.ts';
	import { segmentsOf } from '#lib/room/voice.svelte.ts';
	import { MicError, Microphone, explainMic } from '#lib/voice/microphone.ts';

	let { voice }: { voice: StoredVoice } = $props();

	let mic: Microphone | null = null;
	let context: AudioContext | null = null;
	let timer: ReturnType<typeof setInterval> | null = null;
	let element = $state<HTMLAudioElement | null>(null);
	let checking = $state(false);
	let starting = $state(false);
	let hearing = $state(false);
	let level = $state(0);
	let problem = $state<string | null>(null);
	let attempt = 0;

	const meter = $derived(Array.from({ length: 12 }, (_, i) => i < level));
	/** What the microphone depends on: a change opens it again while it is checked. */
	const shape = $derived(
		[
			voice.settings.input,
			voice.settings.echoCancellation,
			voice.settings.noiseSuppression,
			voice.settings.autoGainControl,
			voice.settings.denoise,
			voice.settings.gate
		].join('|')
	);
	let shaped = '';

	$effect(() => {
		const now = shape;
		if (checking && shaped !== '' && now !== shaped) void open();
		shaped = now;
	});

	$effect(() => {
		mic?.setSensitivity(voice.settings.sensitivity);
	});

	$effect(() => {
		const output = voice.settings.output;
		if (element && 'setSinkId' in element) void element.setSinkId(output ?? '').catch(() => {});
	});

	async function open(): Promise<void> {
		const mine = ++attempt;
		starting = true;
		problem = null;
		try {
			context ??= new AudioContext();
			await context.resume().catch(() => {});
			const opened = await Microphone.open(voice.settings);
			if (mine !== attempt) {
				opened.close();
				return;
			}
			mic?.close();
			mic = opened;
			voice.denoiseProblem = opened.denoiseProblem;
			opened.ontrack = () => {
				voice.denoiseProblem = opened.denoiseProblem;
				opened.meter(context);
				listen();
			};
			opened.meter(context);
			checking = true;
			timer ??= setInterval(() => {
				const now = mic?.level() ?? null;
				level = now === null ? 0 : segmentsOf(now);
			}, 100);
			listen();
			// The devices' names come once the browser has given a microphone.
			await voice.listDevices();
		} catch (error) {
			if (mine !== attempt) return;
			problem = explainMic(error instanceof MicError ? error.problem : 'failed');
			stop();
		} finally {
			if (mine === attempt) starting = false;
		}
	}

	/** Play the microphone back to the speakers, or stop. */
	function listen(): void {
		if (!element) return;
		if (hearing && mic) {
			element.srcObject = new MediaStream([mic.track]);
			void element.play().catch(() => {});
		} else {
			element.pause();
			element.srcObject = null;
		}
	}

	function stop(): void {
		attempt += 1;
		if (timer) clearInterval(timer);
		timer = null;
		mic?.close();
		mic = null;
		hearing = false;
		listen();
		void context?.close().catch(() => {});
		context = null;
		checking = false;
		level = 0;
	}

	onDestroy(stop);
</script>

<div class="flex flex-col gap-3" data-testid="mic-check" data-checking={checking}>
	<div class="flex flex-wrap items-center gap-3">
		{#if checking}
			<button class="ui-btn small" type="button" onclick={stop} data-testid="mic-stop">
				Stop the check
			</button>
		{:else}
			<button
				class="ui-btn small amber"
				type="button"
				disabled={starting}
				onclick={open}
				data-testid="mic-start"
			>
				<span class="sprite glyph small glyph-mic" aria-hidden="true"></span>Check the microphone
			</button>
		{/if}
		<span
			class="ui-meter h-4"
			role="img"
			aria-label="Microphone level {level} of 12"
			data-testid="mic-level"
			data-level={level}
		>
			{#each meter as on, i (i)}
				<i class:on></i>
			{/each}
		</span>
	</div>
	<label class="flex items-center gap-3 text-s text-paper">
		<input
			type="checkbox"
			class="size-6 flex-none accent-amber"
			disabled={!checking}
			bind:checked={hearing}
			onchange={listen}
			data-testid="mic-hear"
		/>
		Hear myself (wear headphones, or the speakers feed back)
	</label>
	{#if problem}
		<p class="text-s text-transmit" role="alert">{problem}</p>
	{/if}
	<audio bind:this={element} class="hidden" playsinline></audio>
</div>
