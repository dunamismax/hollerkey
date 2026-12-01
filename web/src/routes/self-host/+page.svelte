<script lang="ts">
	// Run your own (P3.5): HollerKey on a server of one's own, and the app
	// pointed at it (D-12). docs/self-hosting.md (P6.1) has the steps, and
	// deploy/docker/ the Compose kit.
	import PublicPage from '#lib/site/PublicPage.svelte';
	import { SOURCE } from '#lib/site/policies.ts';

	const GUIDE = `${SOURCE}/blob/main/docs/self-hosting.md`;
	import { HEADING, LIST } from '#lib/site/text.ts';
</script>

<PublicPage path="/self-host">
	<p class="text-paper">
		HollerKey is free software, so you can run it yourself: for a family, a club, a crew or a
		company, on a server you own, with nobody else in between.
	</p>

	<section aria-labelledby="needs" class="flex flex-col gap-3">
		<h2 id="needs" class={HEADING}>What it needs</h2>
		<ul class={LIST}>
			<li>A Linux server or virtual machine with a public address and a domain name.</li>
			<li>
				Docker with Compose, or Node.js and PostgreSQL with Caddy (or another server) in front for
				HTTPS.
			</li>
			<li>
				One open port for voice, on UDP and TCP (HollerKey uses 3479), forwarded to the server if it
				is behind a router.
			</li>
		</ul>
		<p>
			A server like this runs a single voice worker for about 16 busy rooms; more workers on more
			ports carry more.
		</p>
	</section>

	<section aria-labelledby="steps" class="flex flex-col gap-3">
		<h2 id="steps" class={HEADING}>Setting it up</h2>
		<p>
			The <a href={GUIDE} rel="external">self-hosting guide</a> has the whole of it. Its Docker Compose
			kit brings up the site, voice, the database and HTTPS together in a few minutes: set your domain
			and a database password, then start it. The guide also covers running it under systemd behind Caddy
			as hollerkey.com does, firewall ports, dynamic DNS, and backing up and restoring.
		</p>
		<p>
			Everything is in the <a href={SOURCE} rel="external">source</a>, free to run, read and change.
		</p>
	</section>

	<section aria-labelledby="app" class="flex flex-col gap-3">
		<h2 id="app" class={HEADING}>The app on your server</h2>
		<p>
			The HollerKey app for iPhone and iPad connects to hollerkey.com at first, and to any HollerKey
			server you add in its settings, by its <span class="font-mono">https://</span> address. A link to
			a server the app has not used yet asks you first, naming the server.
		</p>
	</section>
</PublicPage>
