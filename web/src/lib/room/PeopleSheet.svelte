<script lang="ts">
	// Everyone in the room at once (P3.3b): a grid that fits 2 to 50 people,
	// those on the air first, then raised hands in their order, then the rest
	// as they came in. Each tile has its speaking ring, its badges and the lamp
	// of how well their audio reaches this page; a name opens their sheet. The
	// spatial toggle places each voice by its member's place in the room.
	import QualityLamp from '#lib/room/QualityLamp.svelte';
	import type { MemberVoice } from '#lib/room/voice.svelte.ts';

	type Person = {
		member: number;
		ref: string;
		callsign: string;
		you: boolean;
		host: boolean;
		holder: boolean;
		voice: MemberVoice | null;
	};

	interface Props {
		people: Person[];
		hands: number[];
		capacity: number;
		spatial: boolean;
		inVoice: boolean;
		badge: (person: Person) => string | null;
		onSpatial: (on: boolean) => void;
		onOpen: (member: number) => void;
		onClose: () => void;
	}

	let { people, hands, capacity, spatial, inVoice, badge, onSpatial, onOpen, onClose }: Props =
		$props();

	/** On the air first, then hands in order, then everyone else as they came. */
	const ordered = $derived(
		people
			.map((person, at) => ({
				person,
				at,
				live: person.holder || (person.voice?.speaking ?? false),
				hand: hands.indexOf(person.member)
			}))
			.sort(
				(a, b) =>
					Number(b.live) - Number(a.live) ||
					(a.hand < 0 ? 99 : a.hand) - (b.hand < 0 ? 99 : b.hand) ||
					a.at - b.at
			)
	);
	const compact = $derived(people.length > 12);
</script>

<section
	id="people"
	class="ui-panel fixed inset-x-4 top-16 z-20 mx-auto flex max-h-[calc(100svh-5rem)] max-w-[640px] flex-col gap-3 overflow-y-auto"
	aria-label="Everyone here"
	data-testid="people-sheet"
	tabindex="-1"
>
	<div class="flex items-center justify-between gap-2">
		<h2 class="text-xs tracking-[0.15em] text-mist uppercase">
			{people.length} of {capacity} here
		</h2>
		<div class="flex gap-2">
			{#if inVoice}
				<button
					class="ui-btn small"
					type="button"
					aria-pressed={spatial}
					onclick={() => onSpatial(!spatial)}
					data-testid="spatial-toggle"
				>
					<span class="sprite glyph small glyph-speaker" aria-hidden="true"></span>Spatial
				</button>
			{/if}
			<button class="ui-btn small" type="button" onclick={onClose}>Close</button>
		</div>
	</div>
	<ul
		class={compact
			? 'grid grid-cols-2 gap-2 text-s sm:grid-cols-4'
			: 'grid grid-cols-2 gap-2 sm:grid-cols-3'}
		aria-label="Everyone here"
	>
		{#each ordered as { person, live, hand } (person.member)}
			<li
				class={live
					? 'ui-raised flex flex-col gap-1 ring-2 ring-signal'
					: 'ui-raised flex flex-col gap-1'}
				data-testid="person-tile"
				data-member={person.member}
				data-live={live}
			>
				<span class="flex min-w-0 items-center gap-2">
					<span
						class={person.voice?.speaking || (person.holder && inVoice)
							? 'sprite glyph small glyph-mic ui-speaking'
							: 'sprite glyph small glyph-mic'}
						aria-hidden="true"
					></span>
					{#if person.you}
						<span class="truncate font-semibold">{person.callsign}</span>
					{:else}
						<button
							class="truncate font-semibold underline decoration-dotted underline-offset-4"
							type="button"
							aria-haspopup="dialog"
							onclick={() => onOpen(person.member)}
						>
							{person.callsign}
						</button>
					{/if}
					{#if inVoice}<span class="ml-auto">
							<QualityLamp quality={person.voice?.quality ?? null} />
						</span>{/if}
				</span>
				<span class="flex flex-wrap gap-1">
					{#if person.you}<span class="ui-tag">You</span>{/if}
					{#if person.host}<span class="ui-tag amber">Host</span>{/if}
					{#if person.holder}<span class="ui-tag tx">TX</span>{/if}
					{#if hand >= 0}<span class="ui-tag hand">Hand {hand + 1}</span>{/if}
					{#if badge(person)}<span class="ui-tag listen">{badge(person)}</span>{/if}
				</span>
			</li>
		{/each}
	</ul>
</section>
