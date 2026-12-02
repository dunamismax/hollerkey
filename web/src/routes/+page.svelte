<script lang="ts">
	// The Instant Channel Console (P3.1): one tap makes a room and enters it.
	// The guest is made on the first visit with no form and no account (D-3);
	// their callsign is shown, editable, randomizable and burnable here. The
	// options say how the next room is made: Ephemeral or Persistent (D-6),
	// Single-Speaker Floor Control or Open PTT for a Walkie-Talkie channel
	// (Q-18), and a Room Secret (`#k=`), made in this browser and carried only
	// in the link's fragment, which never reaches the server (D-2). A channel
	// code someone read out (`XXXX-XXXX`), or a link pasted, joins a room (P2.2).
	// The channel dial (P2.5b) holds up to eight saved rooms, CH 1 to CH 8, in
	// this browser's localStorage alone.
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import type * as p from '#lib/protocol-v1.ts';
	import { burn, createRoom, dropALine, rename, session as openSession } from '#lib/room/client.ts';
	import { enteredCode, normalSpokenCode } from '#lib/room/codes.ts';
	import { forgetPreset, readDial, renamePreset, type Dial } from '#lib/room/presets.ts';
	import {
		CONSOLE_ACTIONS,
		CONTROL_NAMES,
		KEEP_NAMES,
		controlHint,
		keepHint,
		type ConsoleAction
	} from '#lib/room/words.ts';
	import { fullTitle, PAGE_LINKS, publicPage } from '#lib/site/pages.ts';
	import { fragmentOf, newLinkSecret } from '#lib/voice/psk.ts';

	type Action = ConsoleAction;

	// The keys' words come from words.ts, which the app shares; their look is the page's.
	const actions = CONSOLE_ACTIONS.map((action) => ({
		...action,
		glyph: `sprite glyph glyph-${action.glyph}`,
		key: action.id === 'walkie_talkie' ? 'ui-btn amber console-key' : 'ui-btn console-key'
	}));

	let guest = $state<p.SessionResponse | null>(null);
	let status = $state('Tuning in…');
	let failure = $state<string | null>(null);
	let busy = $state<Action | null>(null);

	// The options of the next room.
	let showOptions = $state(false);
	let persistent = $state(false);
	let control = $state<p.FloorControl>('single');
	let locked = $state(false);

	// The callsign editor and Burn Identity's confirmation.
	let editing = $state(false);
	let draft = $state('');
	let confirmBurn = $state(false);
	let field = $state<HTMLInputElement | null>(null);

	// A channel code or a link typed in.
	let typedCode = $state('');

	// The channel dial, read from this browser once the page runs.
	let dial = $state<Dial>([]);
	let editingDial = $state(false);
	let renamingSlot = $state<number | null>(null);
	let renameDraft = $state('');
	let renameField = $state<HTMLInputElement | null>(null);
	const saved = $derived(dial.some((preset) => preset !== null));
	const DIAL_GLYPHS: Record<p.RoomMode, string> = {
		walkie_talkie: 'sprite glyph small glyph-radio',
		call: 'sprite glyph small glyph-call',
		meeting: 'sprite glyph small glyph-meeting'
	};

	function storage(): Storage | null {
		try {
			return localStorage;
		} catch {
			return null;
		}
	}

	function forget(slot: number): void {
		const kept = storage();
		if (!kept) return;
		forgetPreset(kept, slot);
		if (renamingSlot === slot) renamingSlot = null;
		dial = readDial(kept);
	}

	function beginRename(slot: number, current: string): void {
		renamingSlot = slot;
		renameDraft = current;
		queueMicrotask(() => renameField?.select());
	}

	function saveRename(event: SubmitEvent): void {
		event.preventDefault();
		if (renamingSlot === null) return;
		const kept = storage();
		if (!kept) return;
		renamePreset(kept, renamingSlot, renameDraft);
		dial = readDial(kept);
		renamingSlot = null;
	}

	function formatTypedCode(): void {
		if (typedCode.includes('/') || typedCode.includes(':') || typedCode.includes('#')) return;
		const spoken = normalSpokenCode(typedCode);
		if (spoken) typedCode = spoken;
	}

	async function tune(link: string): Promise<void> {
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- a preset's link is this site's /r/ path, checked as it is read, with its fragment
		await goto(link);
	}

	onMount(() => {
		dial = readDial(storage());
		void start();
	});

	async function start(): Promise<void> {
		try {
			guest = await openSession();
			status = 'On the air';
			failure = null;
		} catch (error) {
			status = 'Off the air';
			failure = error instanceof Error ? error.message : 'The server cannot be reached.';
		}
	}

	async function enter(action: Action): Promise<void> {
		if (busy || !guest) return;
		busy = action;
		failure = null;
		try {
			const made =
				action === 'line'
					? await dropALine()
					: await createRoom({
							mode: action,
							persistent,
							floor: action === 'walkie_talkie' ? { control, seconds: 60 } : null,
							lobby: false
						});
			// The secret is made here and travels in the fragment alone.
			const fragment = locked ? fragmentOf(newLinkSecret()) : '';
			const path = resolve('/r/[code]', { code: made.invite.code });
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolved; the fragment is the Room Secret's
			await goto(`${path}${fragment}`);
		} catch (error) {
			failure = error instanceof Error ? error.message : 'The room could not be made.';
			busy = null;
		}
	}

	/** Join the room a spoken code or a pasted link opens: its page joins through it. */
	async function joinByCode(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const entered = enteredCode(typedCode);
		if (entered === null) {
			failure = 'That is not a channel code or a link. A channel code looks like K7QM-4TZX.';
			return;
		}
		failure = null;
		const path = resolve('/r/[code]', { code: entered.code });
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolved; a pasted link's fragment is its Room Secret
		await goto(`${path}${entered.fragment}`);
	}

	function edit(): void {
		if (!guest) return;
		draft = guest.callsign;
		editing = true;
		confirmBurn = false;
		queueMicrotask(() => field?.select());
	}

	async function saveCallsign(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		await takeCallsign(draft);
	}

	async function takeCallsign(callsign: string | null): Promise<void> {
		if (!guest) return;
		failure = null;
		try {
			const renamed = await rename(callsign);
			guest = { ...guest, ref: renamed.ref, callsign: renamed.callsign };
			editing = false;
		} catch (error) {
			failure = error instanceof Error ? error.message : 'The callsign could not be changed.';
		}
	}

	async function burnIdentity(): Promise<void> {
		failure = null;
		try {
			await burn();
			guest = null;
			confirmBurn = false;
			editing = false;
			status = 'Identity burned';
			// A new identity, with nothing of the old one.
			guest = await openSession();
			status = 'On the air';
		} catch (error) {
			failure = error instanceof Error ? error.message : 'The identity could not be burned.';
		}
	}

	function keydown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			editing = false;
			confirmBurn = false;
			renamingSlot = null;
		}
	}
</script>

<!-- The description and social card are the server's (hooks.server.ts): a link
     preview never runs this page's script. -->
<svelte:head>
	<title>{fullTitle(publicPage('/'))}</title>
</svelte:head>

<svelte:window onkeydown={keydown} />

<main
	class="mx-auto flex min-h-svh max-w-[720px] flex-col gap-4 px-4 py-4 sm:gap-6 sm:px-6 sm:py-10"
>
	<header class="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
		<h1 class="flex items-center gap-2.5 text-l font-semibold sm:gap-3 sm:text-xl">
			<span class="sprite mark" aria-hidden="true"></span>HollerKey
		</h1>
		<div class="flex items-center gap-2 sm:gap-3">
			<p
				class="flex items-center gap-2 font-mono text-xs tracking-[0.18em] text-amber uppercase sm:text-s sm:tracking-[0.2em]"
			>
				<span class={guest ? 'ui-lamp rx' : 'ui-lamp standby'}></span>{status}
			</p>
			<a class="ui-btn small" href={resolve('/settings')}>
				<span class="sprite glyph small glyph-settings" aria-hidden="true"></span>Settings
			</a>
		</div>
	</header>

	<section
		class="ui-panel flex flex-col gap-2.5 border-[12px] sm:gap-3 sm:border-[16px]"
		aria-label="Your callsign"
	>
		<div class="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
			<p class="flex min-w-0 items-center gap-2 sm:flex-col sm:items-start sm:gap-1">
				<span class="text-xs tracking-[0.15em] text-mist uppercase">Callsign</span>
				<span class="ui-lcd amber truncate text-s sm:text-m" data-testid="callsign">
					{guest?.callsign ?? '· · ·'}
				</span>
			</p>
			<div class="flex flex-wrap gap-1.5 sm:gap-2">
				<button class="ui-btn small" type="button" onclick={edit} disabled={!guest}>Edit</button>
				<button
					class="ui-btn small"
					type="button"
					onclick={() => takeCallsign(null)}
					disabled={!guest}
				>
					Randomize
				</button>
				<button
					class="ui-btn small"
					type="button"
					onclick={() => {
						confirmBurn = true;
						editing = false;
					}}
					disabled={!guest}
				>
					<span class="sprite glyph small glyph-burn" aria-hidden="true"></span>Burn identity
				</button>
			</div>
		</div>
		{#if editing}
			<form class="flex flex-wrap items-end gap-2" onsubmit={saveCallsign}>
				<label class="flex grow flex-col gap-1 text-s text-mist">
					New callsign
					<input
						class="ui-field"
						bind:this={field}
						bind:value={draft}
						maxlength="24"
						minlength="2"
						autocomplete="off"
						spellcheck="false"
						required
					/>
				</label>
				<button class="ui-btn amber" type="submit">Save</button>
				<button class="ui-btn" type="button" onclick={() => (editing = false)}>Cancel</button>
			</form>
		{/if}
		{#if confirmBurn}
			<div class="ui-alert flex flex-col gap-3" role="group" aria-label="Burn identity">
				<p class="text-s text-paper">
					Burning your identity takes you out of every room and erases everything this server keeps
					about you. You get a new callsign.
				</p>
				<div class="flex flex-wrap gap-2">
					<button class="ui-btn transmit" type="button" onclick={burnIdentity}>Burn it</button>
					<button class="ui-btn" type="button" onclick={() => (confirmBurn = false)}>
						Keep it
					</button>
				</div>
			</div>
		{/if}
	</section>

	<section class="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Start a room">
		{#each actions as action (action.id)}
			<button
				class={action.key}
				type="button"
				onclick={() => enter(action.id)}
				disabled={!guest || busy !== null}
				aria-describedby="hint-{action.id}"
			>
				<span class={action.glyph} aria-hidden="true"></span>
				<span class="flex flex-col items-start gap-1">
					<span>{busy === action.id ? 'Tuning…' : action.label}</span>
					<small id="hint-{action.id}" class="font-normal">{action.hint}</small>
				</span>
			</button>
		{/each}
	</section>

	<form
		class="ui-panel flex items-end gap-2 border-[12px] sm:border-[16px]"
		aria-label="Join with a code"
		onsubmit={joinByCode}
	>
		<label class="flex min-w-0 grow flex-col gap-1 text-xs tracking-[0.12em] text-mist uppercase">
			Channel code or link
			<input
				class="ui-field min-w-0 font-mono text-m tracking-[0.06em]"
				bind:value={typedCode}
				oninput={formatTypedCode}
				placeholder="K7QM-4TZX or invite link"
				maxlength="512"
				autocomplete="off"
				autocapitalize="characters"
				spellcheck="false"
				required
				data-testid="channel-code"
			/>
		</label>
		<button class="ui-btn flex-none" type="submit" disabled={!guest}>Join</button>
	</form>

	{#if saved}
		<section class="flex flex-col gap-2" aria-label="Channel dial">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Channel dial</h2>
				<button
					class="ui-btn small"
					type="button"
					aria-pressed={editingDial}
					onclick={() => {
						editingDial = !editingDial;
						if (!editingDial) renamingSlot = null;
					}}
				>
					{editingDial ? 'Done' : 'Edit'}
				</button>
			</div>
			<ul class="grid grid-cols-2 gap-2 sm:grid-cols-4">
				{#each dial as preset, slot (slot)}
					<li class="flex flex-col gap-1">
						{#if preset}
							<button
								class="ui-btn small justify-start"
								type="button"
								onclick={() => tune(preset.link)}
								data-testid="preset"
							>
								<span class={DIAL_GLYPHS[preset.mode]} aria-hidden="true"></span>
								<span class="flex min-w-0 flex-col items-start">
									<span class="font-mono text-xs text-amber">CH {slot + 1}</span>
									<span class="w-full truncate">{preset.label}</span>
								</span>
							</button>
							{#if editingDial}
								{#if renamingSlot === slot}
									<form class="flex flex-col gap-1" onsubmit={saveRename}>
										<input
											class="ui-field min-h-[36px] text-s"
											bind:this={renameField}
											bind:value={renameDraft}
											maxlength="32"
											autocomplete="off"
											aria-label="Local nickname for CH {slot + 1}"
											placeholder="Channel nickname"
											data-testid="preset-rename-field"
										/>
										<div class="grid grid-cols-2 gap-1">
											<button
												class="ui-btn small amber"
												type="submit"
												data-testid="preset-rename-save"
											>
												Save
											</button>
											<button
												class="ui-btn small"
												type="button"
												onclick={() => (renamingSlot = null)}
											>
												Cancel
											</button>
										</div>
									</form>
								{:else}
									<div class="grid grid-cols-2 gap-1">
										<button
											class="ui-btn small"
											type="button"
											onclick={() => beginRename(slot, preset.label)}
											aria-label="Rename CH {slot + 1}, {preset.label}"
											data-testid="preset-rename"
										>
											Rename
										</button>
										<button
											class="ui-btn small"
											type="button"
											onclick={() => forget(slot)}
											aria-label="Forget CH {slot + 1}, {preset.label}"
										>
											Forget
										</button>
									</div>
								{/if}
							{/if}
						{:else}
							<p class="ui-raised font-mono text-xs text-haze">CH {slot + 1} · empty</p>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<section class="flex flex-col gap-3" aria-label="Room options">
		<button
			class="ui-btn small self-start"
			type="button"
			aria-expanded={showOptions}
			aria-controls="room-options"
			onclick={() => (showOptions = !showOptions)}
		>
			<span class="sprite glyph small glyph-settings" aria-hidden="true"></span>Room options
		</button>
		{#if showOptions}
			<div id="room-options" class="ui-raised flex flex-col gap-4">
				<fieldset class="flex flex-col gap-2">
					<legend class="mb-2 text-s text-mist">How long the room lasts</legend>
					<div class="flex flex-wrap gap-2">
						<button
							class="ui-btn choice small"
							type="button"
							aria-pressed={!persistent}
							onclick={() => (persistent = false)}
						>
							{KEEP_NAMES.ephemeral}
						</button>
						<button
							class="ui-btn choice small"
							type="button"
							aria-pressed={persistent}
							onclick={() => (persistent = true)}
						>
							{KEEP_NAMES.persistent}
						</button>
					</div>
					<p class="text-xs text-mist">
						{keepHint(persistent)}
					</p>
				</fieldset>
				<fieldset class="flex flex-col gap-2">
					<legend class="mb-2 text-s text-mist">Walkie-Talkie channels</legend>
					<div class="flex flex-wrap gap-2">
						<button
							class="ui-btn choice small"
							type="button"
							aria-pressed={control === 'single'}
							onclick={() => (control = 'single')}
						>
							{CONTROL_NAMES.single}
						</button>
						<button
							class="ui-btn choice small"
							type="button"
							aria-pressed={control === 'open'}
							onclick={() => (control = 'open')}
						>
							{CONTROL_NAMES.open}
						</button>
					</div>
					<p class="text-xs text-mist">
						{controlHint(control)}
					</p>
				</fieldset>
				<fieldset class="flex flex-col gap-2">
					<legend class="mb-2 text-s text-mist">Room Secret</legend>
					<button
						class="ui-btn choice small self-start"
						type="button"
						aria-pressed={locked}
						onclick={() => (locked = !locked)}
					>
						<span class="sprite glyph small glyph-lock" aria-hidden="true"></span>Lock with a secret
					</button>
					<p class="text-xs text-mist">
						The secret is made on this device and travels only in the link, after the #. The server
						never sees it, so only people with the full link can hear the room.
					</p>
				</fieldset>
			</div>
		{/if}
	</section>

	<p class="min-h-6 text-s text-transmit" role="status" aria-live="polite">
		{failure ?? ''}
	</p>

	<footer class="mt-auto flex flex-col gap-3 border-t border-raised pt-4 text-s text-haze">
		<nav aria-label="About HollerKey">
			<ul class="flex flex-wrap gap-x-4 gap-y-2">
				{#each PAGE_LINKS as link (link.path)}
					<li><a href={resolve(link.path)}>{link.link}</a></li>
				{/each}
			</ul>
		</nav>
		<p>
			No sign-up, no text chat, no tracking, and no server that can hear you. HollerKey is free
			software on
			<a href="https://github.com/dunamismax/hollerkey">GitHub</a> and
			<a href="https://codeberg.org/dunamismax/hollerkey">Codeberg</a>.
		</p>
	</footer>
</main>
