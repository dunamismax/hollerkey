<script lang="ts">
	// The privacy policy (P3.5, in plain words, Q-20): everything
	// the site and the app keep, for how long and why. The facts it states are
	// in policies.ts, which policies.spec.ts holds to the code.
	import { resolve } from '$app/paths';
	import PublicPage from '#lib/site/PublicPage.svelte';
	import {
		CHANNEL_DAYS,
		FORGET_DAYS,
		POLICIES_UPDATED,
		SESSION_DAYS,
		SOURCE
	} from '#lib/site/policies.ts';
	import { HEADING, LIST } from '#lib/site/text.ts';
</script>

<PublicPage path="/privacy">
	<p class="text-paper">
		HollerKey is a free voice service run by one person on a server of their own. It has no
		accounts, no ads and no trackers, it records nothing anyone says, and it never sells or shares
		what it keeps. This page lists everything it keeps, for how long, and why.
	</p>
	<p class="text-s">Last changed {POLICIES_UPDATED}.</p>

	<section aria-labelledby="identity" class="flex flex-col gap-3">
		<h2 id="identity" class={HEADING}>Your identity</h2>
		<p>
			You use HollerKey with no sign-in, no email address, no phone number and no password. The
			server keeps a random id for you, your callsign, and when it was made and last seen. Your
			browser keeps a cookie that says which identity is yours, signed so that nobody else can make
			one; it lasts {SESSION_DAYS} days after your last visit, and an identity not seen for {FORGET_DAYS}
			days is erased. In the iPhone app the same value is kept in the phone’s Keychain instead.
		</p>
		<p>
			<strong class="text-paper">Burn Identity</strong> (in
			<a href={resolve('/settings')}>Settings</a>, or the app’s settings) erases it at once, with
			everything below that names it, and gives you a new one.
		</p>
	</section>

	<section aria-labelledby="rooms" class="flex flex-col gap-3">
		<h2 id="rooms" class={HEADING}>Rooms</h2>
		<ul class={LIST}>
			<li>
				An ephemeral room, the default, is held in the server’s memory alone and never written down:
				not the room, its links, or who was in it. It is gone the moment it empties.
			</li>
			<li>
				A Persistent Channel is kept with its name, its kind, its settings and its links (as a hash
				of each link, never the link itself), until nobody has joined it for {CHANNEL_DAYS} days. It does
				not keep who was in it.
			</li>
			<li>
				A room secret (the part of a link after <span class="font-mono">#k=</span>) or a passphrase
				never reaches the server.
			</li>
		</ul>
	</section>

	<section aria-labelledby="voice" class="flex flex-col gap-3">
		<h2 id="voice" class={HEADING}>Voice</h2>
		<ul class={LIST}>
			<li>
				The microphone is asked for only when you join voice, and used only while you are in it.
			</li>
			<li>
				Voice is end-to-end encrypted (see <a href={resolve('/security')}>Security</a>). The voice
				server passes on sealed audio it cannot open, and is never told who is speaking or how
				loudly.
			</li>
			<li>
				Nothing said is recorded, transcribed or stored. While you are in voice the voice server
				knows your network address, which it needs to deliver the audio; its log holds only counts,
				durations and error codes, never a room, a person or an address.
			</li>
		</ul>
	</section>

	<section aria-labelledby="safety" class="flex flex-col gap-3">
		<h2 id="safety" class={HEADING}>Safety records</h2>
		<p>
			When you mute or block someone, the server keeps that, so it holds across rooms. When you
			report someone, it keeps the report, the room it was made in, and a keyed hash of the network
			it came from (never the address itself), so that one person cannot report someone many times
			over. A suspension of someone’s speaking is kept until it ends. Each of these is erased with
			either person’s identity.
		</p>
	</section>

	<section aria-labelledby="logs" class="flex flex-col gap-3">
		<h2 id="logs" class={HEADING}>The server’s logs</h2>
		<p>
			The web server keeps no access log: no record of who visited which page or opened which
			invite. Limits on how often something can be done are counted by a keyed hash of the network,
			held in memory. The server’s own logs record errors by their kind, with no address, room or
			person.
		</p>
	</section>

	<section aria-labelledby="device" class="flex flex-col gap-3">
		<h2 id="device" class={HEADING}>On your device</h2>
		<p>
			Your settings (microphone, sounds, keys and the like), each person’s volume, and the channels
			and local nicknames on your dial stay in your browser’s own storage, or on your iPhone or
			iPad, and are never sent. The iPhone and iPad app keeps a diagnostics log of voice’s events on
			the device alone, which it never sends; you can copy it yourself. The app tells the server its
			build number, the same for every copy of that build, so older builds keep working.
		</p>
	</section>

	<section aria-labelledby="never" class="flex flex-col gap-3">
		<h2 id="never" class={HEADING}>What it never does</h2>
		<ul class={LIST}>
			<li>
				No ads, no analytics, no tracking across other sites or apps, and no third-party scripts,
				fonts or images: every page is served by this site alone. The app holds no analytics,
				advertising or crash-reporting code from anyone.
			</li>
			<li>Nothing is sold, and nothing is shared with anyone.</li>
			<li>
				It never asks for your name, email address, phone number, location or payment details.
			</li>
		</ul>
	</section>

	<section aria-labelledby="ages" class="flex flex-col gap-3">
		<h2 id="ages" class={HEADING}>Ages</h2>
		<p>
			HollerKey is for adults (18 or older). It is not meant for children and does not knowingly
			keep anything about anyone under 13.
		</p>
	</section>

	<section aria-labelledby="changes" class="flex flex-col gap-3">
		<h2 id="changes" class={HEADING}>Changes and questions</h2>
		<p>
			This page changes when HollerKey does, and its date above says when. Its code is public, with
			every change to this page in its <a href={SOURCE} rel="external">history</a>. For a question
			about privacy, see <a href={resolve('/support')}>Support</a>.
		</p>
	</section>
</PublicPage>
