<script lang="ts">
	// A room's link (P3.1): the page an invite opens, and where the console
	// sends the room's maker. It makes the guest if this browser has none,
	// joins the room through the invite on the room socket (or by the room's id
	// after a reload, once the room admitted the guest) and shows who is in it.
	// The room's voice and the Walkie-Talkie screen come with P3.2.
	//
	// A Room Secret in the fragment (`#k=`) is read here alone and never sent
	// anywhere (D-2): the server sees the code in the path, never the fragment.
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onDestroy, onMount } from 'svelte';
	import type * as p from '#lib/protocol-v1.ts';
	import { session } from '#lib/room/client.ts';
	import { RoomSocket, socketUrl } from '#lib/room/socket.ts';
	import { readFragment } from '#lib/voice/psk.ts';

	const MODES: Record<p.RoomMode, string> = {
		walkie_talkie: 'Walkie-Talkie',
		call: 'Group Call',
		meeting: 'Group Meeting'
	};

	let me = $state<p.SessionResponse | null>(null);
	let room = $state<p.RoomState | null>(null);
	let failure = $state<string | null>(null);
	let lost = $state(false);
	let copied = $state(false);
	let secret = $state<'none' | 'secret' | 'invalid'>('none');
	let socket: RoomSocket | null = null;
	let tried: 'invite' | 'id' | null = null;

	const code = $derived(page.params.code ?? '');
	const stored = () => `hollerkey.room.${code}`;

	const members = $derived(
		(room?.members ?? []).map((member) => ({
			...member,
			you: member.ref === me?.ref,
			host: member.member === room?.host,
			talking: room?.floor?.holder === member.member
		}))
	);
	const holder = $derived(members.find((member) => member.talking) ?? null);

	onMount(() => {
		secret = readFragment(location.hash).kind;
		void enter();
	});

	onDestroy(() => socket?.close());

	function remembered(): string | null {
		try {
			return sessionStorage.getItem(stored());
		} catch {
			return null;
		}
	}

	async function enter(): Promise<void> {
		failure = null;
		lost = false;
		try {
			me = await session();
			socket = await RoomSocket.open(socketUrl(location), { message: heard, closed });
			join();
		} catch (error) {
			failure = error instanceof Error ? error.message : 'The server cannot be reached.';
		}
	}

	function join(): void {
		// After a reload a Drop a Line link is used up, but the room still admits
		// whoever joined through it: they come back by its id.
		const id = remembered();
		tried = id ? 'id' : 'invite';
		socket?.send(
			id ? { type: 'join', room: id, invite: null } : { type: 'join', room: null, invite: code }
		);
	}

	function heard(message: p.ServerMessage): void {
		switch (message.type) {
			case 'room':
				room = message.room;
				failure = null;
				try {
					sessionStorage.setItem(stored(), message.room.id);
				} catch {
					// Kept for the page's life alone.
				}
				return;
			case 'floor.state':
				if (room && message.room === room.id) room = { ...room, floor: message.floor };
				return;
			case 'guest':
				if (me) me = { ...me, callsign: message.callsign };
				return;
			case 'left':
				if (room && message.room === room.id) {
					room = null;
					failure = 'You are no longer in this room.';
				}
				return;
			case 'error':
				if (!room && message.code === 'not_found' && tried === 'id') {
					// The room no longer knows this guest by id: through the invite then.
					try {
						sessionStorage.removeItem(stored());
					} catch {
						// Nothing kept.
					}
					tried = 'invite';
					socket?.send({ type: 'join', room: null, invite: code });
					return;
				}
				failure = message.message;
				return;
		}
	}

	function closed(): void {
		lost = true;
	}

	async function copyLink(): Promise<void> {
		try {
			await navigator.clipboard.writeText(location.href);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			failure = 'The link could not be copied: copy it from the address bar.';
		}
	}

	async function leave(): Promise<void> {
		if (room) socket?.send({ type: 'leave', room: room.id });
		try {
			sessionStorage.removeItem(stored());
		} catch {
			// Nothing kept.
		}
		await goto(resolve('/'));
	}
</script>

<svelte:head>
	<title>{room ? `${room.name} · HollerKey` : 'HollerKey'}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="mx-auto flex min-h-svh max-w-[720px] flex-col gap-5 px-4 py-6 sm:px-6 sm:py-10">
	<header class="flex flex-wrap items-center justify-between gap-3">
		<a class="flex items-center gap-3 text-l font-semibold text-paper" href={resolve('/')}>
			<span class="sprite mark" aria-hidden="true"></span>HollerKey
		</a>
		<button class="ui-btn small" type="button" onclick={leave}>Leave</button>
	</header>

	{#if room}
		<section class="ui-panel flex flex-col gap-3" aria-label="Room">
			<div class="flex flex-wrap items-center gap-3">
				<h1 class="ui-lcd amber text-l">{room.name}</h1>
				<span class="ui-tag">{room.direct ? 'Drop a Line' : MODES[room.mode]}</span>
				<span class="ui-tag">{room.persistent ? 'Persistent' : 'Ephemeral'}</span>
				{#if secret === 'secret'}
					<span class="ui-tag amber">
						<span class="sprite glyph small glyph-lock" aria-hidden="true"></span>Room Secret
					</span>
				{/if}
				{#if room.status === 'ringing'}
					<span class="ui-tag rx">Ringing</span>
				{/if}
			</div>
			{#if room.floor}
				<p class="flex items-center gap-2 text-s text-mist" data-testid="floor">
					<span class={holder ? 'ui-lamp tx lit' : 'ui-lamp rx'}></span>
					{#if room.floor.control === 'open'}
						Open PTT: anyone keys up.
					{:else if holder}
						{holder.you ? 'You are on the air.' : `${holder.callsign} is on the air.`}
					{:else}
						Channel clear. Floor control: one speaker at a time, up to {room.floor.seconds} seconds.
					{/if}
				</p>
			{/if}
			{#if secret === 'invalid'}
				<p class="ui-alert text-s text-transmit">
					This link’s Room Secret is damaged. Ask for the link again.
				</p>
			{/if}
			<div class="flex flex-wrap gap-2">
				<button class="ui-btn small" type="button" onclick={copyLink}>
					<span class="sprite glyph small glyph-link" aria-hidden="true"></span>{copied
						? 'Copied'
						: 'Copy link'}
				</button>
			</div>
		</section>

		<section class="flex flex-col gap-2" aria-label="Members">
			<h2 class="text-s tracking-[0.15em] text-mist uppercase">
				{members.length} of {room.capacity} here
			</h2>
			<ul class="flex flex-col gap-2">
				{#each members as member (member.member)}
					<li class="ui-raised flex flex-wrap items-center gap-2">
						<span class="font-semibold">{member.callsign}</span>
						{#if member.you}<span class="ui-tag">You</span>{/if}
						{#if member.host}<span class="ui-tag amber">Host</span>{/if}
						{#if member.talking}<span class="ui-tag tx">TX</span>{/if}
					</li>
				{/each}
			</ul>
		</section>

		<p class="ui-well text-s text-mist">
			Voice is not on the air in rooms yet. Who is here, and the floor, are live.
		</p>
	{:else if !failure}
		<p class="flex items-center gap-2 text-m text-mist" role="status">
			<span class="ui-lamp standby"></span>Tuning in…
		</p>
	{/if}

	{#if failure}
		<div class="ui-alert flex flex-col gap-3" role="alert">
			<p class="text-s text-paper">{failure}</p>
			<a class="ui-btn small self-start" href={resolve('/')}>Back to the console</a>
		</div>
	{/if}
	{#if lost}
		<div class="ui-alert flex flex-col gap-3" role="alert">
			<p class="text-s text-paper">The connection to the server was lost.</p>
			<button class="ui-btn small self-start" type="button" onclick={enter}>Reconnect</button>
		</div>
	{/if}
</main>
