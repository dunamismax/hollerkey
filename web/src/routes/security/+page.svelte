<script lang="ts">
	// Security (P3.5): what HollerKey encrypts, how, what the server can and
	// cannot see, and how anyone checks the code a release serves
	// (/voice-files.json). docs/voice.md has the threat model in full.
	import { resolve } from '$app/paths';
	import PublicPage from '#lib/site/PublicPage.svelte';
	import { SOURCE } from '#lib/site/policies.ts';
	import { HEADING, LIST } from '#lib/site/text.ts';
</script>

<PublicPage path="/security">
	<p class="text-paper">
		Every word said in HollerKey is encrypted on your device before it leaves, and opened only on
		the devices of the people in your room. There is no unencrypted fallback: audio that cannot be
		sealed is not sent.
	</p>

	<section aria-labelledby="how" class="flex flex-col gap-3">
		<h2 id="how" class={HEADING}>How the audio is sealed</h2>
		<ul class={LIST}>
			<li>
				Each frame of audio is sealed with <strong class="text-paper">SFrame</strong> (RFC 9605), using
				AES-128-GCM, before your browser or the app hands it to the network.
			</li>
			<li>
				The keys come from an <strong class="text-paper">MLS</strong> group (RFC 9420) made by the people
				in the room. Whenever someone joins or leaves, the group moves to a new key, so a person who has
				left cannot hear what is said after, and a newcomer cannot hear what was said before.
			</li>
			<li>
				The voice server relays sealed frames it cannot open. It strips the audio-level marker that
				would tell it who is speaking; the speaking rings on your screen are worked out on your
				device after the audio is opened.
			</li>
			<li>Nothing is recorded, transcribed or stored, by the server or anyone else.</li>
		</ul>
	</section>

	<section aria-labelledby="code" class="flex flex-col gap-3">
		<h2 id="code" class={HEADING}>The safety code</h2>
		<p>
			Every room shows a <strong class="text-paper">four-word safety code</strong>, worked out from
			the room’s keys. Read it aloud: if everyone sees the same four words, everyone holds the same
			keys, and nobody, the server included, has slipped into the room’s encryption. The code
			changes when someone joins or leaves.
		</p>
		<p>
			If a key in the room belongs to nobody the room let in, your microphone is held at once and
			the safety code opens with a warning, before a word reaches them.
		</p>
	</section>

	<section aria-labelledby="secret" class="flex flex-col gap-3">
		<h2 id="secret" class={HEADING}>The room secret</h2>
		<p>
			A link can end in <span class="font-mono text-paper">#k=</span> and a secret, or a room can be
			locked with a spoken passphrase. The secret stays on your device: browsers never send the part
			of a link after the <span class="font-mono">#</span>, and HollerKey never sends it either. It
			is mixed into every key of the room, so even a server that let a stranger into the group could
			not make them hear a word.
		</p>
	</section>

	<section aria-labelledby="sees" class="flex flex-col gap-3">
		<h2 id="sees" class={HEADING}>What the server can see</h2>
		<p>
			To run a room the server has to know who is in it: each person’s callsign, a random reference
			for them, and whether they are on the air. It sees network addresses while it delivers audio,
			and keeps none of them in its logs. It never sees what is said. See
			<a href={resolve('/privacy')}>Privacy</a> for everything it keeps.
		</p>
	</section>

	<section aria-labelledby="check" class="flex flex-col gap-3">
		<h2 id="check" class={HEADING}>Checking the code</h2>
		<p>
			In a browser, the encryption is done by code the site sends, so it is only as good as that
			code. The code is <a href={SOURCE} rel="external">public</a>, and every release lists the
			SHA-256 of each file its pages run at
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a file the build writes, not a route -->
			<a href="/voice-files.json">/voice-files.json</a>, with voice’s own files apart, so anyone can
			build the same release from the source and compare. The iPhone app does the same encryption in
			its own code, and talks to browsers in the same rooms.
		</p>
	</section>
</PublicPage>
