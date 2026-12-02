<script lang="ts">
	// Security (P3.5, P6B.2): cryptographic summary, threat model overview,
	// what the server can and cannot see, and a 3-line /voice-files.json bundle
	// verification explainer. docs/voice.md has the threat model in full.
	import { resolve } from '$app/paths';
	import PublicPage from '#lib/site/PublicPage.svelte';
	import { SOURCE } from '#lib/site/policies.ts';
	import { HEADING, LIST } from '#lib/site/text.ts';

	const VERIFY_COMMANDS = [
		'curl -s https://hollerkey.com/healthz https://hollerkey.com/voice-files.json',
		'git checkout <revision> && cd web && pnpm install --frozen-lockfile && pnpm build',
		'diff -u <(curl -s https://hollerkey.com/voice-files.json) build/client/voice-files.json'
	].join('\n');
</script>

<PublicPage path="/security">
	<p class="text-paper">
		Every word said in HollerKey is encrypted on your device before it leaves, and opened only on
		the devices of the people in your room. There is no unencrypted fallback: audio that cannot be
		sealed is dropped.
	</p>

	<section aria-labelledby="summary" class="flex flex-col gap-3">
		<h2 id="summary" class={HEADING}>Cryptographic summary</h2>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="overflow-x-auto rounded-m border border-bezel/50 bg-well"
			role="region"
			aria-label="Cryptographic summary table"
			tabindex="0"
		>
			<table class="w-full border-collapse text-left text-s">
				<caption class="sr-only">HollerKey end-to-end encryption primitives</caption>
				<thead>
					<tr class="border-b border-bezel/50 text-xs tracking-wider text-haze uppercase">
						<th scope="col" class="px-3 py-2.5 font-semibold">Layer</th>
						<th scope="col" class="px-3 py-2.5 font-semibold">Standard &amp; parameters</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-bezel/30 text-mist">
					<tr>
						<th scope="row" class="px-3 py-2.5 font-semibold text-paper">Frame sealing</th>
						<td class="px-3 py-2.5">
							SFrame (RFC 9605, suite <span class="font-mono text-paper">0x0004</span>
							<span class="font-mono">AES_128_GCM_SHA256_128</span>), minimal 2-byte KID (8-bit
							sender leaf + 4-bit epoch), 128-packet anti-replay window.
						</td>
					</tr>
					<tr>
						<th scope="row" class="px-3 py-2.5 font-semibold text-paper">Group keys</th>
						<td class="px-3 py-2.5">
							MLS (RFC 9420, suite <span class="font-mono text-paper">0x0001</span>
							<span class="font-mono">MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519</span>):
							<span class="font-mono">ts-mls</span> in browsers and Rust
							<span class="font-mono">mls-rs</span> on iPhone &amp; iPad.
						</td>
					</tr>
					<tr>
						<th scope="row" class="px-3 py-2.5 font-semibold text-paper">Room Secret</th>
						<td class="px-3 py-2.5">
							Optional RFC 9420 External PSK derived locally from URL
							<span class="font-mono text-paper">#k=</span> fragment or spoken passphrase (PBKDF2-SHA256
							+ HKDF-SHA256). Never leaves your device.
						</td>
					</tr>
					<tr>
						<th scope="row" class="px-3 py-2.5 font-semibold text-paper">Safety code</th>
						<td class="px-3 py-2.5">
							4 BIP-39 words (44 bits) stretched from MLS
							<span class="font-mono">epoch_authenticator</span> via 60 × 10,000 PBKDF2-SHA256 rounds;
							any unverified leaf halts outbound audio immediately.
						</td>
					</tr>
					<tr>
						<th scope="row" class="px-3 py-2.5 font-semibold text-paper">Media relay</th>
						<td class="px-3 py-2.5">
							48 kHz mono Opus (FEC + DTX) over DTLS-SRTP through a mediasoup SFU that strips
							<span class="font-mono">ssrc-audio-level</span> and holds zero decryption keys.
						</td>
					</tr>
				</tbody>
			</table>
		</div>
	</section>

	<section aria-labelledby="how" class="flex flex-col gap-3">
		<h2 id="how" class={HEADING}>How the audio is sealed</h2>
		<ul class={LIST}>
			<li>
				Each Opus frame is sealed with <strong class="text-paper">SFrame</strong> (RFC 9605) using non-extractable
				keys before WebRTC sends it over the network.
			</li>
			<li>
				Keys come from an <strong class="text-paper">MLS</strong> group (RFC 9420) shared by the people
				in the room. Whenever someone joins, leaves or is removed, the group rotates to a new epoch, giving
				forward secrecy and post-compromise security.
			</li>
			<li>
				The voice relay forwards ciphertext it cannot open. It strips the RTP audio-level extension
				so it never learns who is speaking or how loudly; speaking rings and meters are computed on
				your device after decryption.
			</li>
			<li>Nothing is recorded, transcribed or stored, by the server or anyone else.</li>
		</ul>
	</section>

	<section aria-labelledby="code" class="flex flex-col gap-3">
		<h2 id="code" class={HEADING}>The safety code</h2>
		<p>
			Tap the <strong class="text-paper">Encrypted · Signal</strong> bar in any room to view its
			<strong class="text-paper">four-word safety code</strong>. Read the four words aloud: if
			everyone hears and sees the same four words, everyone holds the exact same MLS keys and
			nobody, the server included, has slipped into the room’s encryption.
		</p>
		<p>
			If a key in the MLS tree belongs to nobody the room admitted, your microphone is held
			immediately and the safety sheet opens with a warning before a single word reaches them.
		</p>
	</section>

	<section aria-labelledby="secret" class="flex flex-col gap-3">
		<h2 id="secret" class={HEADING}>The room secret</h2>
		<p>
			A link can end in <span class="font-mono text-paper">#k=</span> and a secret, or a room can be locked
			with a spoken passphrase. Browsers never send URL fragments to any server, and neither does the
			iPhone and iPad app. The secret is bound into every MLS epoch as an External PSK, so even a dishonest
			server that tried to inject a stranger could not let them hear a word.
		</p>
	</section>

	<section aria-labelledby="sees" class="flex flex-col gap-3">
		<h2 id="sees" class={HEADING}>What the server can see</h2>
		<p>
			To run a room the server must know who is in it: each person’s callsign, a random reference
			for them, and when a Walkie-Talkie floor is held. The voice relay sees network addresses while
			delivering packets and logs only counts, durations and error codes—never rooms, callsigns or
			IP addresses. It never sees what is said. See <a href={resolve('/privacy')}>Privacy</a> for everything
			it keeps.
		</p>
	</section>

	<section aria-labelledby="check" class="flex flex-col gap-3">
		<h2 id="check" class={HEADING}>Verify the live browser bundle</h2>
		<p>
			In a browser, encryption runs in the code the site serves. The source is
			<a href={SOURCE} rel="external">public</a>, and every release publishes the SHA-256 of every
			script, worker and WebAssembly file it serves at
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a file the build writes, not a route -->
			<a href="/voice-files.json">/voice-files.json</a> (separating voice’s crypto chunks from the rest
			of the page). Check the live server against source in three lines:
		</p>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre
			class="ui-well overflow-x-auto rounded-m px-3.5 py-3 font-mono text-xs leading-relaxed text-paper"
			tabindex="0"><code>{VERIFY_COMMANDS}</code></pre>
		<p class="text-s">
			The native iPhone and iPad app compiles the same SFrame and Rust
			<span class="font-mono">mls-rs</span> engine directly on-device and joins the exact same rooms as
			browsers.
		</p>
	</section>
</PublicPage>
