<script lang="ts">
	// The frame of a public page (P3.5): the mark and the way to the console
	// above, the page's own text in one column, and every public page linked
	// at its foot. Rendered on the server (each route's `ssr = true`), with no
	// script of its own.
	import { resolve } from '$app/paths';
	import type { Snippet } from 'svelte';
	import PageMeta from './PageMeta.svelte';
	import { PAGE_LINKS, publicPage, type PublicPath } from './pages.ts';
	import { SOURCE } from './policies.ts';

	let { path, children }: { path: Exclude<PublicPath, '/'>; children: Snippet } = $props();
	const page = $derived(publicPage(path));
</script>

<PageMeta {path} />

<div class="mx-auto flex min-h-svh max-w-[760px] flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10">
	<header class="flex flex-wrap items-center justify-between gap-3">
		<a class="flex items-center gap-2 text-m font-semibold text-paper" href={resolve('/')}>
			<span class="sprite mark" aria-hidden="true"></span>HollerKey
		</a>
		<a class="ui-btn small" href={resolve('/')}>Open the console</a>
	</header>

	<main class="ui-panel flex flex-col gap-4 text-m text-mist sm:px-8 sm:py-6">
		<h1 class="text-xl font-semibold text-paper">{page.title}</h1>
		{@render children()}
	</main>

	<footer class="flex flex-col gap-3 text-xs text-mist">
		<nav aria-label="About HollerKey">
			<ul class="flex flex-wrap gap-x-4 gap-y-2">
				{#each PAGE_LINKS as link (link.path)}
					<li>
						<a href={resolve(link.path)} aria-current={link.path === path ? 'page' : undefined}>
							{link.link}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
		<p>
			HollerKey is free software under the GPL, version 3 or later.
			<a href={SOURCE} rel="external">The source</a>.
		</p>
	</footer>
</div>
