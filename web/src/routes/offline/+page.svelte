<script lang="ts">
	// The offline notice (P3.5). It has no script: Try again is a link to the
	// console, which the browser loads afresh. Never indexed.
	import { resolve } from '$app/paths';
</script>

<svelte:head>
	<title>Offline · HollerKey</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main
	class="mx-auto flex min-h-svh max-w-[480px] flex-col items-center justify-center gap-6 px-4 py-6 text-center"
>
	<span class="sprite mark" aria-hidden="true"></span>
	<h1 class="text-xl font-semibold text-paper">You are offline</h1>
	<p class="text-m text-mist">
		HollerKey needs the internet: every room is live, and nothing is kept on this device to play
		back. Check your connection, then try again.
	</p>
	<p class="flex items-center gap-2 font-mono text-s tracking-[0.2em] text-amber uppercase">
		<span class="ui-lamp standby"></span>No signal
	</p>
	<a class="ui-btn" href={resolve('/')}>Try again</a>
</main>
