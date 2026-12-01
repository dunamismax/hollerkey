<script lang="ts">
	// A connection's quality as a lamp (P3.3b): green good, amber fair, crimson
	// poor (docs/design.md: crimson is a problem), dark until measured. Its
	// words are read out, never shown.
	import type { Quality } from '#lib/room/voice.svelte.ts';

	let { quality }: { quality: Quality | null } = $props();

	const LAMPS: Record<Quality, string> = {
		good: 'ui-lamp rx',
		fair: 'ui-lamp standby',
		poor: 'ui-lamp tx'
	};
</script>

<span
	class="flex flex-none items-center"
	data-testid="quality-lamp"
	data-quality={quality ?? 'none'}
>
	<span class={quality ? LAMPS[quality] : 'ui-lamp'} aria-hidden="true"></span>
	<span class="sr-only">{quality ? `Signal ${quality}` : 'Signal not measured'}</span>
</span>
