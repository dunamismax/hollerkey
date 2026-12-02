<script lang="ts">
	// Run your own (P3.5, P6B.2): 60-second Docker Quickstart with prebuilt
	// multi-arch GHCR images + doctor.sh, bare-metal systemd option, and custom
	// server support in the iPhone and iPad app (D-12).
	import PublicPage from '#lib/site/PublicPage.svelte';
	import { SOURCE } from '#lib/site/policies.ts';
	import { HEADING, LIST } from '#lib/site/text.ts';

	const GUIDE = `${SOURCE}/blob/main/docs/self-hosting.md`;
	const QUICKSTART = [
		'git clone https://github.com/dunamismax/hollerkey.git',
		'cd hollerkey/deploy/docker && cp .env.example .env',
		'# Edit .env: set HOLLERKEY_DOMAIN and POSTGRES_PASSWORD (openssl rand -hex 24)',
		'docker compose up -d && ./doctor.sh'
	].join('\n');

	let copied = $state(false);
	let resetTimer: ReturnType<typeof setTimeout> | null = null;

	async function copyQuickstart() {
		try {
			await navigator.clipboard.writeText(QUICKSTART);
			copied = true;
			if (resetTimer) clearTimeout(resetTimer);
			resetTimer = setTimeout(() => {
				copied = false;
			}, 2000);
		} catch {
			copied = false;
		}
	}
</script>

<PublicPage path="/self-host">
	<p class="text-paper">
		HollerKey is free software (GPL-3.0-or-later), built to self-host in 60 seconds: run your own
		server for a family, a club, a crew or a company, with nobody else in between.
	</p>

	<section aria-labelledby="quickstart" class="flex flex-col gap-3">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<h2 id="quickstart" class={HEADING}>60-second Docker quickstart</h2>
			<button type="button" class="ui-btn small" onclick={copyQuickstart}>
				{copied ? 'Copied' : 'Copy commands'}
			</button>
		</div>
		<p>
			Prebuilt multi-arch images (<span class="font-mono text-paper">linux/amd64</span> and
			<span class="font-mono text-paper">linux/arm64</span>) run straight from GitHub Container
			Registry with zero compilation on a 1 GB VPS, ARM cloud instance, or Raspberry Pi 4/5:
		</p>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre
			class="ui-well overflow-x-auto rounded-m px-3.5 py-3 font-mono text-xs leading-relaxed text-paper"
			tabindex="0"><code>{QUICKSTART}</code></pre>
		<p class="text-s">
			<span class="font-mono text-paper">./doctor.sh</span> checks your HTTPS headers,
			zero-access-log Caddy config, web and voice health, database migrations, key isolation, and
			live UDP + TCP port
			<span class="font-mono">3479</span> reachability, printing exact fixes if a firewall or router
			port forward is missing. Pass <span class="font-mono">--build</span> to build from source instead.
		</p>
	</section>

	<section aria-labelledby="needs" class="flex flex-col gap-3">
		<h2 id="needs" class={HEADING}>What it needs</h2>
		<ul class={LIST}>
			<li>
				A Linux machine (1 vCPU, 1 GB RAM, x86_64 or ARM64) with a public address and a domain name.
			</li>
			<li>
				Docker Engine with the Compose plugin, or bare-metal Node.js 26, PostgreSQL 18 and Caddy
				under systemd (how <span class="font-mono">hollerkey.com</span> runs).
			</li>
			<li>
				Ports <span class="font-mono text-paper">80/tcp</span> and
				<span class="font-mono text-paper">443/tcp+udp</span> for HTTPS, plus
				<span class="font-mono text-paper">3479/udp+tcp</span> for encrypted audio, open in your firewall
				and forwarded if behind a router.
			</li>
		</ul>
		<p>
			One voice worker carries about 16 busy rooms (600 forwarded streams per core); raise
			<span class="font-mono">VOICE_WORKERS</span> on larger hosts. See the full
			<a href={GUIDE} rel="external">self-hosting guide</a> for systemd, dynamic DNS, ARM/Raspberry
			Pi notes, firewall troubleshooting, and backups. Everything is in the
			<a href={SOURCE} rel="external">source</a>.
		</p>
	</section>

	<section aria-labelledby="app" class="flex flex-col gap-3">
		<h2 id="app" class={HEADING}>The iPhone &amp; iPad app on your server</h2>
		<p>
			The native HollerKey app defaults to <span class="font-mono">hollerkey.com</span> and connects
			to any self-hosted server you add in Settings by its <span class="font-mono">https://</span> address.
			Opening an invite link for an unfamiliar server always asks you first, naming the domain before
			sending a single request.
		</p>
	</section>
</PublicPage>
