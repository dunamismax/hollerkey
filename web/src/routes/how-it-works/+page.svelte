<script lang="ts">
	// How HollerKey works (P3.5, P6B.2): the three kinds of room, invites,
	// ephemeral vs persistent rooms, and the native iPhone/iPad app.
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
				to talk, and let go to listen. With Single-Speaker Floor Control on by default, one person talks
				at a time with synthesized radio clicks and roger beeps, a configurable turn timer (default 60
				seconds) so a stuck key never blocks the channel, a busy tone if you key up over someone, and
				host priority break-in. Slide up the key to latch it, switch to Tap mode, or flip to Open PTT
				so anyone can talk at once.
			</li>
			<li>
				<strong class="text-paper">Group Call.</strong> A live speaker stage where everyone talks
				and hears at once, with RNNoise noise suppression on the web, Apple hardware voice
				processing on iPhone and iPad, per-speaker volume (0–200%), spatial stereo audio on the web,
				mute, deafen, and listen-only. <strong class="text-paper">Drop a Line</strong> starts a 1-on-1
				ephemeral call with a single-use link in one tap.
			</li>
			<li>
				<strong class="text-paper">Group Meeting.</strong> The live speaker stage with host moderation.
				Participants raise a hand into a live queue, and the host can lock the room, admit people from
				a knock-to-join waiting lobby, politely mute everyone, switch room modes mid-call, or remove someone
				with instant key rotation.
			</li>
		</ul>
		<p>
			Every room holds up to {ROOM_CEILING} people. The host can switch a room between Walkie-Talkie,
			Group Call and Group Meeting while people are talking.
		</p>
	</section>

	<section aria-labelledby="invites" class="flex flex-col gap-3">
		<h2 id="invites" class={HEADING}>Inviting people</h2>
		<ul class={LIST}>
			<li>A direct link to the room, copied or shared in one tap.</li>
			<li>
				An on-device QR code drawn on your screen, scanned by any phone camera or the iOS app.
			</li>
			<li>
				A short spoken code (eight letters and digits, like <span class="font-mono text-paper">
					KQ7M-2XRT
				</span>) to read aloud to someone who types it into the console.
			</li>
			<li>
				One-time, time-expiring, max-use and host-rotatable links so you stay in control of who can
				walk in.
			</li>
		</ul>
		<p>
			Any link can carry a <strong class="text-paper">room secret</strong> after a
			<span class="font-mono">#k=</span> fragment, or you can lock a room with a spoken passphrase.
			Browsers never send the fragment to the server, so only people with the full link or
			passphrase can decrypt the room. See <a href={resolve('/security')}>Security</a>.
		</p>
	</section>

	<section aria-labelledby="keeping" class="flex flex-col gap-3">
		<h2 id="keeping" class={HEADING}>Rooms that keep nothing</h2>
		<p>
			A room is <strong class="text-paper">ephemeral</strong> by default: the server holds it
			strictly in memory, writes zero database rows, and destroys it when empty. Choose a
			<strong class="text-paper">Persistent Channel</strong> when a family, crew or team wants a
			stable channel name and link that survives restarts until nobody has joined for {CHANNEL_DAYS} days.
			Nothing anyone says is recorded or transcribed in either.
		</p>
		<p>
			You have no account. Your device holds a signed anonymous identity with a customizable
			callsign, and <strong class="text-paper">Burn Identity</strong> erases it at once. Up to eight
			channels can be saved to your local <strong class="text-paper">Channel Dial</strong>
			(<span class="font-mono">CH 1–CH 8</span>) with device-local nicknames that never leave your
			device.
		</p>
	</section>

	<section aria-labelledby="app" class="flex flex-col gap-3">
		<h2 id="app" class={HEADING}>Web, iPhone and iPad together</h2>
		<p>
			The native HollerKey app for iPhone and iPad shares every room, invite and 4-word safety code
			with desktop and mobile browsers. It stays live in the background with the screen locked,
			integrates with CallKit, AirPods and wired headset buttons, keys up from the Action Button,
			and connects to <span class="font-mono">hollerkey.com</span> or any self-hosted server. In a browser,
			HollerKey can also be installed as a standalone app from your browser’s menu.
		</p>
	</section>
</PublicPage>
