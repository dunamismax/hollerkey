<script lang="ts">
	// The Safety Verification Sheet (P3.4, D-2): the room's 4-word safety code,
	// to be read aloud, who holds the keys in this epoch (every leaf of the MLS
	// group, by the callsign of the member it names), and how the room's voice
	// is locked. A leaf the room does not know is a stranger: the page holds its
	// microphone (EpochKeys) and this sheet opens by itself with a warning.
	// Nothing here is a secret: the code is derived from the epoch's
	// authenticator, the same on every screen, and the Room Secret is named by
	// its kind alone.
	import type * as p from '#lib/protocol-v1.ts';
	import type { GroupView, RoomSecret, Telemetry } from '#lib/room/voice.svelte.ts';

	interface Props {
		words: string[];
		group: GroupView | null;
		telemetry?: Telemetry | null;
		members: p.RoomMember[];
		secret: RoomSecret['kind'];
		strangers: boolean;
		onClose: () => void;
	}

	let { words, group, telemetry = null, members, secret, strangers, onClose }: Props = $props();

	const ms = (value: number | null | undefined) =>
		value === null || value === undefined ? '—' : `${value} ms`;
	const locked = $derived(secret === 'link' || secret === 'passphrase');

	const SECRET_WORDS: Record<RoomSecret['kind'], string> = {
		link: 'Locked with a Room Secret from the link. The server never sees it.',
		passphrase: 'Locked with a passphrase. The server never sees it.',
		none: 'No Room Secret: the safety code alone shows that nobody else holds the keys.',
		invalid: 'The link’s Room Secret cannot be read. Ask for the link again.'
	};

	const leaves = $derived(
		(group?.leaves ?? []).map((one) => {
			const member = members.find((m) => m.ref === one.ref && m.member === one.member) ?? null;
			return {
				...one,
				you: one.leaf === group?.leaf,
				name: one.stranger
					? 'Not in this room'
					: (member?.callsign ?? (one.ref === null ? 'Unnamed' : 'Just left'))
			};
		})
	);
	// Strangers first, then by leaf.
	const shown = $derived(
		[...leaves].sort((a, b) => Number(b.stranger) - Number(a.stranger) || a.leaf - b.leaf)
	);
</script>

<div
	id="safety-code"
	class="ui-panel fixed inset-x-4 top-16 z-20 mx-auto flex max-h-[calc(100svh-5rem)] max-w-[440px] flex-col gap-3 overflow-y-auto"
	role="region"
	aria-label="Safety code"
	tabindex="-1"
	data-testid="safety-sheet"
>
	<div class="flex items-center justify-between gap-2">
		<p class="text-xs tracking-[0.15em] text-mist uppercase">Safety code</p>
		<button class="ui-btn small" type="button" onclick={onClose} data-testid="safety-close">
			Close
		</button>
	</div>
	{#if strangers}
		<p class="ui-alert text-s text-paper" role="alert" data-testid="stranger-warning">
			Someone holds this room’s keys who is not in the room. Your microphone is held until they are
			gone. Read the code aloud: if anyone sees different words, leave.
		</p>
	{/if}
	{#if words.length > 0}
		<p class="ui-lcd amber text-l" data-testid="safety-code">{words.join(' ')}</p>
	{:else}
		<p class="text-s text-mist">Working it out…</p>
	{/if}
	<p class="text-s text-mist">
		Read it aloud: everyone in this room sees the same four words. Different words mean someone else
		holds the encryption.
	</p>
	<p
		class="text-s {secret === 'invalid' ? 'text-transmit' : 'text-paper-dim'}"
		data-testid="psk-status"
	>
		{#if secret === 'link' || secret === 'passphrase'}<span
				class="sprite glyph small glyph-lock"
				aria-hidden="true"
			></span>{/if}{SECRET_WORDS[secret]}
	</p>
	{#if group}
		<details class="text-s" open={strangers} data-testid="leaves">
			<summary class="cursor-pointer text-mist">
				Who holds the keys: {leaves.length}
				{leaves.length === 1 ? 'person' : 'people'}, epoch {group.epoch}
			</summary>
			<ul class="mt-2 flex flex-col gap-1" aria-label="Who holds the keys">
				{#each shown as one (one.leaf)}
					<li
						class="flex items-center gap-2"
						data-testid="leaf"
						data-leaf={one.leaf}
						data-stranger={one.stranger}
					>
						<span class="ui-lcd w-[44px] text-center text-xs" title="Leaf {one.leaf}">
							{one.leaf}
						</span>
						<span class={one.stranger ? 'font-semibold text-transmit' : 'text-paper'}>
							{one.name}
						</span>
						{#if one.you}<span class="ui-tag">You</span>{/if}
						{#if one.stranger}<span class="ui-tag tx">Stranger</span>{/if}
					</li>
				{/each}
			</ul>
		</details>
	{/if}
	<div class="flex flex-col gap-2 border-t border-bezel/40 pt-3">
		<h3 class="text-xs tracking-[0.15em] text-mist uppercase">Connection & encryption</h3>
		<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-s" data-testid="telemetry">
			<dt class="text-mist">Frames</dt>
			<dd class="font-mono break-all text-paper" data-testid="telemetry-cipher">
				SFrame AES_128_GCM_SHA256_128
			</dd>
			<dt class="text-mist">Group</dt>
			<dd class="font-mono break-all text-paper">MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519</dd>
			<dt class="text-mist">Epoch</dt>
			<dd class="font-mono text-paper" data-testid="telemetry-epoch">
				{group ? `${group.epoch} (leaf ${group.leaf})` : '—'}
			</dd>
			<dt class="text-mist">Room Secret</dt>
			<dd class="text-paper" data-testid="telemetry-psk">
				{#if locked}<span class="ui-tag amber">
						<span class="sprite glyph small glyph-lock" aria-hidden="true"></span>PSK bound
					</span>{:else}None{/if}
			</dd>
			<dt class="text-mist">Opus</dt>
			<dd class="font-mono text-paper" data-testid="telemetry-bitrate">
				{telemetry ? `${telemetry.bitrate / 1000} kbps` : '—'}
			</dd>
			<dt class="text-mist">Round trip</dt>
			<dd class="font-mono text-paper" data-testid="telemetry-rtt">{ms(telemetry?.rtt)}</dd>
			<dt class="text-mist">Jitter</dt>
			<dd class="font-mono text-paper" data-testid="telemetry-jitter">{ms(telemetry?.jitter)}</dd>
			<dt class="text-mist">Loss</dt>
			<dd class="font-mono text-paper" data-testid="telemetry-loss">
				{telemetry ? `${(telemetry.loss * 100).toFixed(1)}%` : '—'}
			</dd>
			<dt class="text-mist">Transport</dt>
			<dd class="font-mono text-paper" data-testid="telemetry-transport">
				{telemetry?.transport?.toUpperCase() ?? '—'}
			</dd>
		</dl>
		<p class="text-xs text-mist">
			The voice service forwards frames it cannot open and never records them.
		</p>
	</div>
</div>
