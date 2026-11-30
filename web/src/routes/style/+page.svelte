<script lang="ts">
	// The design kit's reference page (P0.5, docs/design.md): every token, frame,
	// key, lamp and sprite as the site draws them. It is not linked from the site
	// and asks search engines to leave it out. `pnpm visual` captures it.

	// Each swatch's class is written out whole, so Tailwind finds it.
	const swatches = [
		['well', 'bg-well'],
		['chassis', 'bg-chassis'],
		['panel', 'bg-panel'],
		['raised', 'bg-raised'],
		['bezel', 'bg-bezel'],
		['haze', 'bg-haze'],
		['mist', 'bg-mist'],
		['paper-dim', 'bg-paper-dim'],
		['paper', 'bg-paper'],
		['white', 'bg-white'],
		['amber-deep', 'bg-amber-deep'],
		['amber-dark', 'bg-amber-dark'],
		['amber', 'bg-amber'],
		['amber-light', 'bg-amber-light'],
		['signal-deep', 'bg-signal-deep'],
		['signal-dark', 'bg-signal-dark'],
		['signal', 'bg-signal'],
		['transmit-deep', 'bg-transmit-deep'],
		['transmit-dark', 'bg-transmit-dark'],
		['transmit', 'bg-transmit'],
		['blue-light', 'bg-blue-light'],
		['violet-light', 'bg-violet-light']
	];
	const sizes = [
		['text-xs', '12px', 'text-xs'],
		['text-s', '14px', 'text-s'],
		['text-m', '16px', 'text-m'],
		['text-l', '20px', 'text-l'],
		['text-xl', '32px', 'text-xl'],
		['text-xxl', '48px', 'text-xxl']
	];
	const inks = [
		['paper', 'text-paper'],
		['paper-dim', 'text-paper-dim'],
		['mist', 'text-mist'],
		['haze', 'text-haze'],
		['amber', 'text-amber'],
		['amber-light', 'text-amber-light'],
		['signal', 'text-signal'],
		['transmit', 'text-transmit'],
		['blue-light', 'text-blue-light'],
		['violet-light', 'text-violet-light']
	];
	const glyphs = [
		'radio',
		'call',
		'meeting',
		'line',
		'mic',
		'mic-off',
		'listen',
		'deafen',
		'speaker',
		'hand',
		'link',
		'qr',
		'lock',
		'shield',
		'signal',
		'settings',
		'burn'
	].map((name) => ({ name, className: `sprite glyph glyph-${name}` }));
	const lamps = [
		['Off', 'ui-lamp'],
		['Standby', 'ui-lamp standby'],
		['Receive', 'ui-lamp rx'],
		['Transmit', 'ui-lamp tx lit'],
		['Busy', 'ui-lamp busy']
	];
	// Meter levels as a list of lit segments, built here and not in the template.
	const meters = [0, 3, 8, 10, 12].map((level) => ({
		level,
		segments: Array.from({ length: 12 }, (_, i) => i < level)
	}));
</script>

<svelte:head>
	<title>Design kit · HollerKey</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="mx-auto flex max-w-[1080px] flex-col gap-10 px-4 py-10">
	<header class="flex items-center gap-3">
		<span class="sprite mark" aria-hidden="true"></span>
		<h1 class="text-xl font-semibold">Design kit</h1>
		<span class="ui-tag amber">P0.5</span>
	</header>

	<section class="flex flex-col gap-4" aria-label="Palette">
		<h2 class="text-l font-semibold">Palette</h2>
		<ul class="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3">
			{#each swatches as [name, swatch] (name)}
				<li class="flex flex-col gap-1">
					<span class="h-12 rounded-[6px] {swatch} [box-shadow:0_0_0_1px_rgb(255_255_255/0.1)]"
					></span>
					<span class="font-mono text-xs text-mist">{name}</span>
				</li>
			{/each}
		</ul>
	</section>

	<section class="flex flex-col gap-4" aria-label="Type">
		<h2 class="text-l font-semibold">Type</h2>
		<div class="flex flex-col gap-2">
			{#each sizes as [name, px, size] (name)}
				<p class={size}>{name} · {px} · Channel open</p>
			{/each}
			<p class="font-mono text-m text-signal">font-mono · CH 04 · 4F7Q-K2MX · 00:58</p>
		</div>
		<div class="ui-panel flex flex-wrap gap-x-6 gap-y-2">
			{#each inks as [name, ink] (name)}
				<span class="{ink} font-semibold">{name}</span>
			{/each}
		</div>
	</section>

	<section class="flex flex-col gap-4" aria-label="Frames">
		<h2 class="text-l font-semibold">Frames</h2>
		<div class="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-6">
			<div class="ui-panel">ui-panel</div>
			<div class="ui-raised">ui-raised</div>
			<div class="ui-well">ui-well</div>
			<div class="ui-amber">ui-amber</div>
			<div class="ui-alert text-transmit">ui-alert: a stranger holds encryption</div>
		</div>
	</section>

	<section class="flex flex-col gap-4" aria-label="Keys">
		<h2 class="text-l font-semibold">Keys</h2>
		<div class="flex flex-wrap items-center gap-4">
			<button class="ui-btn" type="button">Join</button>
			<button class="ui-btn amber" type="button">New channel</button>
			<button class="ui-btn signal" type="button">Admit</button>
			<button class="ui-btn transmit" type="button">Burn identity</button>
			<button class="ui-btn choice" type="button" aria-pressed="true">Floor control</button>
			<button class="ui-btn choice" type="button" aria-pressed="false">Open PTT</button>
			<button class="ui-btn small" type="button">
				<span class="sprite glyph small glyph-link" aria-hidden="true"></span>Copy link
			</button>
			<button class="ui-btn" type="button" disabled>Locked</button>
		</div>
	</section>

	<section class="flex flex-col gap-4" aria-label="Push to talk">
		<h2 class="text-l font-semibold">Push to talk</h2>
		<div class="flex flex-wrap items-center gap-12 py-4">
			<button class="ui-ptt" type="button">Key<small>Hold to talk</small></button>
			<button class="ui-ptt" type="button" data-state="tx">TX<small>Transmitting</small></button>
			<button class="ui-ptt compact" type="button" data-state="rx">
				RX<small>Receiving</small>
			</button>
			<button class="ui-ptt compact" type="button" data-state="busy" aria-disabled="true">
				Busy<small>In use</small>
			</button>
		</div>
	</section>

	<section class="flex flex-col gap-4" aria-label="Lamps, meter and readouts">
		<h2 class="text-l font-semibold">Lamps, meter and readouts</h2>
		<div class="flex flex-wrap items-center gap-6">
			{#each lamps as [name, lamp] (name)}
				<span class="flex items-center gap-2 text-s text-mist">
					<span class={lamp}></span>{name}
				</span>
			{/each}
		</div>
		<div class="flex flex-wrap items-center gap-6">
			{#each meters as meter (meter.level)}
				<span class="ui-meter" role="img" aria-label="Level {meter.level} of 12">
					{#each meter.segments as on, i (i)}
						<i class:on></i>
					{/each}
				</span>
			{/each}
		</div>
		<div class="flex flex-wrap items-center gap-4">
			<span class="ui-lcd">CH 04</span>
			<span class="ui-lcd amber">4F7Q-K2MX</span>
			<span class="ui-lcd">00:58</span>
			<span class="ui-tag">Muted</span>
			<span class="ui-tag tx">TX</span>
			<span class="ui-tag rx">RX</span>
			<span class="ui-tag amber">Host</span>
			<span class="ui-tag listen">Listening</span>
			<span class="ui-tag hand">Hand up</span>
			<span class="ui-kbd">Space</span>
			<span class="ui-kbd">V</span>
		</div>
		<div class="flex items-center gap-4">
			<span class="sprite glyph glyph-mic ui-speaking" aria-hidden="true"></span>
			<span class="text-s text-mist">ui-speaking: a member's ring while they talk</span>
		</div>
	</section>

	<section class="flex flex-col gap-4" aria-label="Fields">
		<h2 class="text-l font-semibold">Fields</h2>
		<div class="flex flex-wrap items-center gap-4">
			<label class="flex flex-col gap-1 text-s text-mist">
				Callsign
				<input class="ui-field" value="Ridge Lark 42" maxlength="24" />
			</label>
			<label class="flex flex-col gap-1 text-s text-mist">
				Bitrate
				<select class="ui-field">
					<option>Low (24 kbps)</option>
					<option selected>Standard (48 kbps)</option>
					<option>Studio (96 kbps)</option>
				</select>
			</label>
			<label class="flex flex-col gap-1 text-s text-mist">
				Volume
				<input class="ui-range w-60" type="range" min="0" max="200" value="100" />
			</label>
		</div>
	</section>

	<section class="flex flex-col gap-4" aria-label="Sprites">
		<h2 class="text-l font-semibold">Sprites</h2>
		<ul class="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-3">
			{#each glyphs as glyph (glyph.name)}
				<li class="ui-well flex flex-col items-center gap-2">
					<span class={glyph.className} aria-hidden="true"></span>
					<span class="font-mono text-xs text-mist">{glyph.name}</span>
				</li>
			{/each}
		</ul>
	</section>
</main>
