<script lang="ts">
	// The Phase 0 shell: the console (P3.1) replaces it. It says what HollerKey
	// is and that it is not open yet, and promises nothing that is not built.
</script>

<svelte:head>
	<title>HollerKey</title>
	<meta
		name="description"
		content="Anonymous, self-hosted, end-to-end encrypted walkie-talkie, voice calls and group audio meetings."
	/>
</svelte:head>

<main class="mx-auto flex min-h-svh max-w-[640px] flex-col justify-center gap-6 px-6 py-12">
	<p class="flex items-center gap-2 font-mono text-s tracking-[0.2em] text-amber uppercase">
		<span class="ui-lamp standby"></span>Standby
	</p>
	<h1 class="flex items-center gap-3 text-xl font-semibold">
		<span class="sprite mark" aria-hidden="true"></span>HollerKey
	</h1>
	<p class="text-l text-haze">
		Anonymous, end-to-end encrypted walkie-talkie, voice calls and group audio meetings. No sign-up,
		no text chat, and no server that can hear you.
	</p>
	<p class="border-t border-raised pt-6 text-s text-haze">
		HollerKey is being built in the open and is not on the air yet. Follow the work on
		<a href="https://github.com/dunamismax/hollerkey">GitHub</a> or
		<a href="https://codeberg.org/dunamismax/hollerkey">Codeberg</a>.
	</p>
</main>
