<script lang="ts">
	// The Live Audio Telemetry drawer (P3.3b): what protects the voice and how
	// it travels. The frame cipher (SFrame, RFC 9605) and the group's suite
	// (MLS, RFC 9420) with its epoch, whether a Room Secret is bound in as an
	// External PSK, the Opus bitrate asked for, and the connection as measured:
	// round trip, jitter, loss, and UDP or TCP. Never a key or a secret.
	import type { GroupView, Telemetry } from '#lib/room/voice.svelte.ts';

	interface Props {
		telemetry: Telemetry | null;
		group: GroupView | null;
		locked: boolean;
		onClose: () => void;
	}

	let { telemetry, group, locked, onClose }: Props = $props();

	const ms = (value: number | null | undefined) =>
		value === null || value === undefined ? '—' : `${value} ms`;
</script>

<section
	id="telemetry"
	class="ui-panel fixed inset-x-4 top-16 z-20 mx-auto flex max-h-[calc(100svh-5rem)] max-w-[440px] flex-col gap-3 overflow-y-auto"
	aria-label="Telemetry"
	data-testid="telemetry-sheet"
	tabindex="-1"
>
	<div class="flex items-center justify-between gap-2">
		<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Telemetry</h2>
		<button class="ui-btn small" type="button" onclick={onClose}>Close</button>
	</div>
	<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-s" data-testid="telemetry">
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
</section>
