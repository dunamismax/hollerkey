<script lang="ts">
	// The Invite Sheet (P3.4, on P2.2's invites): the room's link as a QR code
	// drawn on this device and as text, with or without its `#k=` Room Secret;
	// Copy, and the system's Share where the browser has one (Web Share); a
	// spoken channel code that works for an hour; links that work once, for a
	// while or for so many people; the host's new link that retires the old
	// ones; and Save to dial (P2.5b). The Room Secret is only ever in the
	// fragment: drawn here, copied or shared by the person, sent to no server.
	import { onMount } from 'svelte';
	import type * as p from '#lib/protocol-v1.ts';
	import { createInvite } from '#lib/room/client.ts';
	import { renamePreset, savePreset } from '#lib/room/presets.ts';
	import { qrPicture } from '#lib/room/qr.ts';

	interface Props {
		room: p.RoomState;
		/** The room's link as this page holds it, its fragment included. */
		link: string;
		/** The fragment holds a Room Secret. */
		secret: boolean;
		host: boolean;
		/** The host retires every link for a new one; resolves with what to say. */
		onRotate: () => Promise<string>;
		/** The device-local dial changed (saved or renamed). */
		onDialChange?: () => void;
		onClose: () => void;
	}

	let { room, link, secret, host, onRotate, onDialChange, onClose }: Props = $props();

	/** How long a made link works, in seconds; null for as long as the room. */
	const LIFETIMES: { value: number | null; label: string }[] = [
		{ value: null, label: 'As long as the room' },
		{ value: 900, label: '15 minutes' },
		{ value: 3600, label: '1 hour' },
		{ value: 86_400, label: '24 hours' }
	];
	/** How many people a made link lets in; null for anyone. */
	const USES: { value: number | null; label: string }[] = [
		{ value: null, label: 'Anyone' },
		{ value: 1, label: 'One person' },
		{ value: 5, label: '5 people' },
		{ value: 10, label: '10 people' },
		{ value: 25, label: '25 people' },
		{ value: 100, label: '100 people' }
	];

	let withSecret = $state(true);
	let made = $state<p.InviteLink | null>(null);
	let lifetime = $state('');
	let uses = $state('1');
	let making = $state(false);
	let spoken = $state<p.InviteLink | null>(null);
	let spokenBusy = $state(false);
	let said = $state<string | null>(null);
	let failure = $state<string | null>(null);
	let copied = $state(false);
	let canShare = $state(false);
	let savedSlot = $state<number | null>(null);
	let dialNickname = $state('');

	const base = $derived(new URL(link));
	const shown = $derived(
		`${base.origin}${made?.path ?? base.pathname}${secret && withSecret ? base.hash : ''}`
	);
	const qr = $derived(qrPicture(shown));

	onMount(() => {
		canShare = typeof navigator.share === 'function';
	});

	function choice(value: string): number | null {
		return value === '' ? null : Number(value);
	}

	/** What a made link does, in words. */
	function madeWords(invite: p.InviteLink): string {
		const parts: string[] = [];
		if (invite.max_uses === 1) parts.push('It lets one person in');
		else if (invite.max_uses !== null) parts.push(`It lets ${invite.max_uses} people in`);
		if (invite.expires_at !== null) {
			const at = new Date(invite.expires_at * 1000).toLocaleTimeString([], {
				hour: '2-digit',
				minute: '2-digit'
			});
			parts.push(`${parts.length ? 'and stops' : 'It stops'} working at ${at}`);
		}
		return parts.length ? `${parts.join(' ')}.` : 'It works as long as the room.';
	}

	async function copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(shown);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			failure = 'The link could not be copied: copy it from the text above.';
		}
	}

	async function share(): Promise<void> {
		try {
			await navigator.share({ title: 'HollerKey', url: shown });
		} catch (error) {
			// Closing the system's sheet is not a failure.
			if ((error as Error | null)?.name !== 'AbortError') {
				failure = 'The link could not be shared: copy it instead.';
			}
		}
	}

	async function makeLink(): Promise<void> {
		if (making) return;
		making = true;
		failure = null;
		said = null;
		try {
			made = await createInvite(room.id, {
				expires_in: choice(lifetime),
				max_uses: choice(uses),
				spoken: false
			});
		} catch (error) {
			failure = error instanceof Error ? error.message : 'No link could be made.';
		} finally {
			making = false;
		}
	}

	/** A spoken channel code for the room, working for an hour. */
	async function makeSpokenCode(): Promise<void> {
		if (spokenBusy) return;
		spokenBusy = true;
		failure = null;
		try {
			spoken = await createInvite(room.id, { expires_in: 3600, max_uses: null, spoken: true });
		} catch (error) {
			failure = error instanceof Error ? error.message : 'No code could be made.';
		} finally {
			spokenBusy = false;
		}
	}

	async function rotate(): Promise<void> {
		failure = null;
		try {
			said = await onRotate();
			made = null;
		} catch (error) {
			failure = error instanceof Error ? error.message : 'No new link could be made.';
		}
	}

	/** Keep the room on this browser's channel dial: its link, the fragment too, never sent anywhere. */
	function saveToDial(): void {
		try {
			const label = dialNickname.trim() || room.name;
			const slot = savePreset(localStorage, {
				link: `${base.pathname}${base.hash}`,
				label,
				mode: room.mode
			});
			savedSlot = slot;
			if (slot !== null) {
				if (!dialNickname.trim()) dialNickname = room.name;
				onDialChange?.();
			}
			said =
				slot === null
					? 'The dial is full: forget a channel on the console first.'
					: `Saved as CH ${slot + 1}.`;
		} catch {
			said = 'This browser keeps nothing for this site.';
		}
	}

	function saveDialNickname(event: SubmitEvent): void {
		event.preventDefault();
		if (savedSlot === null) return;
		try {
			const updated = renamePreset(localStorage, savedSlot, dialNickname);
			if (updated) {
				dialNickname = updated.label;
				onDialChange?.();
				said = `Saved as CH ${savedSlot + 1} (${updated.label}).`;
			}
		} catch {
			said = 'This browser keeps nothing for this site.';
		}
	}
</script>

<section
	id="invite"
	class="ui-panel fixed inset-x-4 top-16 z-20 mx-auto flex max-h-[calc(100svh-5rem)] max-w-[440px] flex-col gap-3 overflow-y-auto"
	aria-label="Invite"
	data-testid="invite-sheet"
	tabindex="-1"
>
	<div class="flex items-center justify-between gap-2">
		<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Invite</h2>
		<button class="ui-btn small" type="button" onclick={onClose}>Close</button>
	</div>
	<svg
		class="size-[200px] flex-none self-center"
		viewBox="0 0 {qr.size} {qr.size}"
		shape-rendering="crispEdges"
		role="img"
		aria-label="QR code of this room’s link"
		data-testid="invite-qr"
		data-size={qr.size}
	>
		<rect class="fill-white" width={qr.size} height={qr.size} />
		<path class="fill-well" d={qr.path} />
	</svg>
	<p class="font-mono text-xs break-all text-paper-dim" data-testid="invite-link">{shown}</p>
	{#if made}
		<p class="text-s text-amber" data-testid="invite-made">
			{madeWords(made)}
			<button
				class="underline decoration-dotted underline-offset-4"
				type="button"
				onclick={() => (made = null)}
			>
				Show the room’s link
			</button>
		</p>
	{/if}
	{#if secret}
		<label class="flex items-center gap-3 text-s text-paper">
			<input
				type="checkbox"
				class="size-6 flex-none accent-amber"
				bind:checked={withSecret}
				data-testid="invite-with-secret"
			/>
			Include the Room Secret (#k=)
		</label>
	{/if}
	<p class="text-s text-mist">
		{#if secret && withSecret}
			This QR code and link hold the Room Secret: share them only with people who should hear the
			room.
		{:else if secret}
			This link leaves out the Room Secret: whoever opens it sees who is here but hears nobody until
			they have the full link.
		{:else}
			Scan it with a phone’s camera, or copy the link.
		{/if}
	</p>
	<div class="flex flex-wrap gap-2">
		<button class="ui-btn small" type="button" onclick={copy} data-testid="invite-copy">
			<span class="sprite glyph small glyph-link" aria-hidden="true"></span>{copied
				? 'Copied'
				: 'Copy link'}
		</button>
		{#if canShare}
			<button class="ui-btn small" type="button" onclick={share} data-testid="invite-share">
				Share…
			</button>
		{/if}
		{#if !room.direct}
			<button class="ui-btn small" type="button" onclick={saveToDial} data-testid="save-preset">
				Save to dial
			</button>
			<button
				class="ui-btn small"
				type="button"
				disabled={spokenBusy}
				onclick={makeSpokenCode}
				data-testid="make-spoken"
			>
				{spoken ? 'Another channel code' : 'Channel code'}
			</button>
			{#if host}
				<button class="ui-btn small" type="button" onclick={rotate} data-testid="invite-rotate">
					New link
				</button>
			{/if}
		{/if}
	</div>
	{#if said}
		<p class="text-s text-mist" role="status" data-testid="preset-saved">{said}</p>
	{/if}
	{#if savedSlot !== null && !room.direct}
		<form class="flex items-end gap-2" onsubmit={saveDialNickname}>
			<label class="flex min-w-0 grow flex-col gap-1 text-xs text-mist">
				Nickname on this device (optional)
				<input
					class="ui-field min-h-[40px] text-s"
					bind:value={dialNickname}
					maxlength="32"
					autocomplete="off"
					placeholder="e.g. Family, Trail Crew"
					data-testid="dial-nickname"
				/>
			</label>
			<button class="ui-btn small amber flex-none" type="submit" data-testid="dial-nickname-save">
				Rename
			</button>
		</form>
	{/if}
	{#if spoken?.spoken}
		<p class="ui-lcd amber self-start text-l" data-testid="spoken-code">{spoken.spoken}</p>
		<p class="text-s text-mist">
			Read it out: typed into the console, it opens this room for an hour.{secret
				? ' It does not carry the Room Secret: whoever joins by it also needs the full link or the passphrase to hear anyone.'
				: ''}
		</p>
	{/if}
	{#if !room.direct}
		<div
			class="flex flex-col gap-2 border-t border-bezel/40 pt-3"
			role="group"
			aria-label="Make a link"
		>
			<p class="text-xs tracking-[0.15em] text-mist uppercase" aria-hidden="true">Make a link</p>
			<div class="grid grid-cols-2 gap-2">
				<label class="flex flex-col gap-1 text-s text-mist">
					Works for
					<select class="ui-field" bind:value={lifetime} data-testid="invite-lifetime">
						{#each LIFETIMES as one (one.label)}
							<option value={one.value === null ? '' : String(one.value)}>{one.label}</option>
						{/each}
					</select>
				</label>
				<label class="flex flex-col gap-1 text-s text-mist">
					Lets in
					<select class="ui-field" bind:value={uses} data-testid="invite-uses">
						{#each USES as one (one.label)}
							<option value={one.value === null ? '' : String(one.value)}>{one.label}</option>
						{/each}
					</select>
				</label>
			</div>
			<button
				class="ui-btn small self-start"
				type="button"
				disabled={making}
				onclick={makeLink}
				data-testid="invite-make"
			>
				Make this link
			</button>
		</div>
	{/if}
	{#if failure}
		<p class="text-s text-transmit" role="alert">{failure}</p>
	{/if}
</section>
