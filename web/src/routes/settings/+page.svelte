<script lang="ts">
	// Settings away from a room (P3.4): voice's settings as this browser keeps
	// them for the next room, a microphone check, the keys, and the guest's
	// identity with Burn Identity behind a confirmation (D-3). The room's own
	// drawer shows the same voice settings and applies them at once.
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import type * as p from '#lib/protocol-v1.ts';
	import { burn, session } from '#lib/room/client.ts';
	import MicCheck from '#lib/room/MicCheck.svelte';
	import { SHORTCUTS } from '#lib/room/shortcuts.ts';
	import { StoredVoice } from '#lib/room/stored-voice.svelte.ts';
	import VoiceSettingsFields from '#lib/room/VoiceSettingsFields.svelte';
	import { Earcons } from '#lib/voice/earcons.ts';

	const voice = new StoredVoice();
	let guest = $state<p.SessionResponse | null>(null);
	let confirmBurn = $state(false);
	let said = $state<string | null>(null);
	let failure = $state<string | null>(null);
	let sound: AudioContext | null = null;

	onMount(() => {
		session()
			.then((made) => (guest = made))
			.catch((error: unknown) => {
				failure = error instanceof Error ? error.message : 'The server cannot be reached.';
			});
		return () => void sound?.close().catch(() => {});
	});

	/** The Roger Beep at the volume chosen, made here. */
	function beep(): void {
		try {
			sound ??= new AudioContext();
			void sound.resume().catch(() => {});
			new Earcons(sound, {
				enabled: voice.settings.earcons,
				volume: voice.settings.earconVolume
			}).play('roger');
		} catch {
			failure = 'This browser cannot play the beep.';
		}
	}

	async function burnIdentity(): Promise<void> {
		failure = null;
		try {
			await burn();
			confirmBurn = false;
			guest = await session();
			said = `Your identity is burned. You are ${guest.callsign} now.`;
		} catch (error) {
			failure = error instanceof Error ? error.message : 'The identity could not be burned.';
		}
	}
</script>

<svelte:head>
	<title>Settings · HollerKey</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<svelte:window
	onkeydown={(event) => {
		if (event.key === 'Escape') confirmBurn = false;
	}}
/>

<main class="mx-auto flex min-h-svh max-w-[720px] flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10">
	<header class="flex flex-wrap items-center justify-between gap-3">
		<h1 class="flex items-center gap-3 text-xl font-semibold">
			<span class="sprite mark" aria-hidden="true"></span>Settings
		</h1>
		<a class="ui-btn small" href={resolve('/')}>Back to the console</a>
	</header>
	<p class="text-s text-mist">
		They stay in this browser and apply to every room you open here. Nothing is sent anywhere.
	</p>

	<section class="ui-panel flex flex-col gap-4" aria-label="Voice">
		<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Voice</h2>
		<MicCheck {voice} />
		<VoiceSettingsFields {voice} onBeep={beep} />
	</section>

	<section class="ui-panel flex flex-col gap-3" aria-label="Keyboard">
		<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Keyboard</h2>
		<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-s" data-testid="shortcuts">
			{#each SHORTCUTS as shortcut (shortcut.keys)}
				<dt><kbd class="ui-kbd">{shortcut.keys}</kbd></dt>
				<dd class="text-paper">{shortcut.text}</dd>
			{/each}
		</dl>
		<p class="text-xs text-mist">None of them acts while you type in a field.</p>
	</section>

	<section class="ui-panel flex flex-col gap-3" aria-label="Identity">
		<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Identity</h2>
		<p class="flex flex-wrap items-center gap-3 text-s text-mist">
			You are
			<span class="ui-lcd amber" data-testid="callsign">{guest?.callsign ?? '· · ·'}</span>
		</p>
		<p class="text-s text-mist">
			No account, no email, no phone number: this browser holds your identity alone, for 180 days
			after your last visit.
		</p>
		{#if confirmBurn}
			<div class="ui-alert flex flex-col gap-3" role="group" aria-label="Burn identity">
				<p class="text-s text-paper">
					Burning your identity takes you out of every room and erases everything this server keeps
					about you. You get a new callsign. Your settings and channel dial stay in this browser.
				</p>
				<div class="flex flex-wrap gap-2">
					<button class="ui-btn transmit" type="button" onclick={burnIdentity}>Burn it</button>
					<button class="ui-btn" type="button" onclick={() => (confirmBurn = false)}>
						Keep it
					</button>
				</div>
			</div>
		{:else}
			<button
				class="ui-btn small self-start"
				type="button"
				disabled={!guest}
				onclick={() => {
					confirmBurn = true;
					said = null;
				}}
			>
				<span class="sprite glyph small glyph-burn" aria-hidden="true"></span>Burn identity
			</button>
		{/if}
	</section>

	<p class="min-h-6 text-s" role="status" aria-live="polite">
		{#if failure}<span class="text-transmit">{failure}</span>{:else if said}<span
				class="text-paper"
			>
				{said}
			</span>{/if}
	</p>
</main>
