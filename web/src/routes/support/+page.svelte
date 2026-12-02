<script lang="ts">
	// Support (P3.5): the common problems and their fixes, and where to ask
	// (Q-8: the public issue trackers, no email address).
	import { resolve } from '$app/paths';
	import PublicPage from '#lib/site/PublicPage.svelte';
	import { CONTACT, REPORT_REVIEW_DAYS } from '#lib/site/policies.ts';
	import { HEADING, LIST } from '#lib/site/text.ts';
</script>

<PublicPage path="/support">
	<p class="text-paper">
		Most problems have a quick fix, below. If yours does not, ask on the issue tracker.
	</p>

	<section aria-labelledby="joining" class="flex flex-col gap-3">
		<h2 id="joining" class={HEADING}>Getting into a room</h2>
		<ul class={LIST}>
			<li>
				Open the whole link you were sent. A link that ends in <span class="font-mono">#k=</span> and
				a secret needs that part too, or the room’s voice will not open for you. If a room uses a spoken
				passphrase, tap “Have a passphrase?” before joining voice.
			</li>
			<li>
				A spoken code goes into the console’s “Channel code or link” field. A code that says nothing
				is found may have expired: ask for a new one.
			</li>
			<li>
				If the room is locked, or the host lets people in from a waiting lobby, wait for the host,
				or ask them to open it.
			</li>
		</ul>
	</section>

	<section aria-labelledby="voice" class="flex flex-col gap-3">
		<h2 id="voice" class={HEADING}>Voice</h2>
		<ul class={LIST}>
			<li>
				<strong class="text-paper">Nobody hears you.</strong> Allow the microphone when the browser
				asks, and check it in <a href={resolve('/settings')}>Settings</a>, whose meter moves when
				you speak. On a Walkie-Talkie channel, hold the key while you talk.
			</li>
			<li>
				<strong class="text-paper">You hear nobody.</strong> Tap “Turn on sound” if the room shows it
				(browsers start sound only after a tap), and check that you are not deafened.
			</li>
			<li>
				<strong class="text-paper">Voice will not connect.</strong> Some networks block the port voice
				uses (3479, UDP and TCP). Try another network, such as your phone’s.
			</li>
			<li>
				<strong class="text-paper">Use a current browser</strong>: Chrome, Edge, Firefox or Safari.
				Voice needs a browser that can encrypt audio frames.
			</li>
		</ul>
	</section>

	<section aria-labelledby="code" class="flex flex-col gap-3">
		<h2 id="code" class={HEADING}>The safety code</h2>
		<p>
			Tap the <strong class="text-paper">Encrypted · Signal</strong> pill at the top of any room to
			see its four-word safety code and live connection telemetry. If the four words differ between
			two people, or the room warns that someone is in its encryption who is not in the room, stop
			talking and start a new room with a fresh link. See
			<a href={resolve('/security')}>Security</a>.
		</p>
	</section>

	<section aria-labelledby="app" class="flex flex-col gap-3">
		<h2 id="app" class={HEADING}>The iPhone and iPad app</h2>
		<p>
			If the app’s voice fails, open its settings and copy the diagnostics log before you leave the
			room, then paste it into an issue. It names no room or person.
		</p>
	</section>

	<section aria-labelledby="ask" class="flex flex-col gap-3">
		<h2 id="ask" class={HEADING}>Asking for help, or reporting a problem</h2>
		<p>
			HollerKey has no email address. Open an issue on either tracker; they are public, so never put
			a room’s link or secret in one. Open reports are reviewed within {REPORT_REVIEW_DAYS} days.
		</p>
		<ul class={LIST}>
			{#each CONTACT as place (place.url)}
				<li><a href={place.url} rel="external">{place.name}</a></li>
			{/each}
		</ul>
		<p>
			To report someone in a room, open their name in the room and choose Report. Mute and Block act
			at once, for you.
		</p>
	</section>
</PublicPage>
