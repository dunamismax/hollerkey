<script lang="ts">
	// How HollerKey works (P3.5): the three kinds of room, invites, and rooms
	// that keep nothing, in plain words.
	import { resolve } from '$app/paths';
	import PublicPage from '#lib/site/PublicPage.svelte';
	import { CHANNEL_DAYS, ROOM_CEILING } from '#lib/site/policies.ts';
	import { HEADING, LIST } from '#lib/site/text.ts';
</script>

<PublicPage path="/how-it-works">
	<p class="text-paper">
		HollerKey is a radio for the internet. Open the console, tap once, and you are on a channel with
		a link to send. Whoever opens the link is on it with you. There is nothing to sign up for and
		nothing to type to anyone: HollerKey is voice and nothing else.
	</p>

	<section aria-labelledby="rooms" class="flex flex-col gap-3">
		<h2 id="rooms" class={HEADING}>Three kinds of room</h2>
		<ul class={LIST}>
			<li>
				<strong class="text-paper">Walkie-Talkie.</strong> Hold the big key (or Space or V on a keyboard)
				to talk, and let go to listen. With floor control, one person talks at a time: the channel says
				who is on the air, and anyone else who keys up hears a busy tone. A turn ends after 60 seconds,
				so a stuck key never holds the channel. Open PTT lets anyone talk at any time. A slide up the
				key latches it, so you can talk without holding it.
			</li>
			<li>
				<strong class="text-paper">Group Call.</strong> Everyone talks and hears at once, as on a
				phone call, with noise suppression, a volume for each person, and mute and deafen.
				<strong class="text-paper">Drop a Line</strong> is a call between two people, with a link that
				works once.
			</li>
			<li>
				<strong class="text-paper">Group Meeting.</strong> A call with a host. People raise a hand to
				speak, and the host can lock the room, let people in from a waiting lobby, mute everyone, or remove
				someone.
			</li>
		</ul>
		<p>
			A room holds up to {ROOM_CEILING} people. The host can switch a room between the three kinds while
			people are in it.
		</p>
	</section>

	<section aria-labelledby="invites" class="flex flex-col gap-3">
		<h2 id="invites" class={HEADING}>Inviting people</h2>
		<ul class={LIST}>
			<li>A link to the room, which you copy or share.</li>
			<li>A QR code, drawn on your own screen, that a phone’s camera opens.</li>
			<li>
				A short spoken code (eight letters and digits, like <span class="font-mono text-paper">
					KQ7M-2XRT
				</span>) to read out to someone who types it into the console.
			</li>
			<li>
				Links that work once, for an hour, or for a number of people, and a new link at any time.
			</li>
		</ul>
		<p>
			A link can carry a <strong class="text-paper">room secret</strong> after a
			<span class="font-mono">#</span>: the part of a link a browser never sends to the server. Only
			people with the whole link can hear the room. See <a href={resolve('/security')}>Security</a>.
		</p>
	</section>

	<section aria-labelledby="keeping" class="flex flex-col gap-3">
		<h2 id="keeping" class={HEADING}>Rooms that keep nothing</h2>
		<p>
			A room is <strong class="text-paper">ephemeral</strong> unless you choose otherwise: the
			server holds it in memory alone, never writes it down, and forgets it the moment it empties. A
			<strong class="text-paper">Persistent Channel</strong> keeps its name and link for a group
			that meets again, until nobody has joined it for {CHANNEL_DAYS} days. Nothing anyone says is recorded,
			in either.
		</p>
		<p>
			You have no account. Your browser holds an identity of its own with a callsign you can change,
			and <strong class="text-paper">Burn Identity</strong> erases it at once. Up to eight channels can
			be saved to your browser’s dial, which never leaves it.
		</p>
	</section>

	<section aria-labelledby="app" class="flex flex-col gap-3">
		<h2 id="app" class={HEADING}>On an iPhone or iPad</h2>
		<p>
			The HollerKey app joins the same rooms as browsers, with the same encryption. In a browser,
			HollerKey can be installed as an app from the browser’s menu.
		</p>
	</section>
</PublicPage>
