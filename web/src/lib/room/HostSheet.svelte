<script lang="ts">
	// The room host's controls (P3.3a, on P2.4's protocol): whoever waits in the
	// lobby, to admit or turn down; the raised hands in order; the lock, the
	// waiting lobby, mute everyone, the room's mode switched live, and a new
	// link that retires the old ones. The host sees callsigns alone (D-1, D-3).
	import type * as p from '#lib/protocol-v1.ts';
	import { CONTROL_NAMES, MODE_NAMES } from '#lib/room/words.ts';

	interface Props {
		room: p.RoomState;
		/** This host's member number, to show Priority Break-In when someone else holds the floor. */
		myMember?: number | null;
		send: (message: p.ClientMessage) => void;
		/** Host Priority Break-In (P5B.2, D-4). */
		onBreakIn?: () => void;
		/** Retire every link of the room for a new one; resolves with what to say. */
		onRotate: () => Promise<string>;
		onClose: () => void;
	}

	let { room, myMember = null, send, onBreakIn, onRotate, onClose }: Props = $props();

	const MODES: readonly p.RoomMode[] = ['walkie_talkie', 'call', 'meeting'];
	const FLOOR_SECONDS = [15, 30, 60, 120] as const;
	let said = $state<string | null>(null);
	let rotating = $state(false);

	const hands = $derived(
		room.hands.flatMap((number) => room.members.find((one) => one.member === number) ?? [])
	);
	const otherHolder = $derived(
		room.mode === 'walkie_talkie' &&
			room.floor?.control === 'single' &&
			room.floor.holder !== null &&
			room.floor.holder !== myMember
			? (room.members.find((one) => one.member === room.floor?.holder) ?? null)
			: null
	);

	async function rotate(): Promise<void> {
		rotating = true;
		try {
			said = await onRotate();
		} catch (error) {
			said = error instanceof Error ? error.message : 'No new link could be made.';
		} finally {
			rotating = false;
		}
	}
</script>

<section
	class="ui-panel fixed inset-x-4 top-16 z-20 mx-auto flex max-h-[calc(100svh-5rem)] max-w-[440px] flex-col gap-3 overflow-y-auto"
	aria-label="Host controls"
	data-testid="host-sheet"
	tabindex="-1"
>
	<div class="flex items-center justify-between gap-2">
		<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Host controls</h2>
		<button class="ui-btn small" type="button" onclick={onClose} data-testid="host-close">
			Close
		</button>
	</div>

	<h3 class="text-xs tracking-[0.15em] text-mist uppercase">Waiting to get in</h3>
	{#if room.waiting.length === 0}
		<p class="text-s text-mist">
			{room.lobby
				? 'Nobody is waiting.'
				: 'The waiting lobby is off: links let people straight in.'}
		</p>
	{:else}
		<ul class="flex flex-col gap-2" aria-label="Waiting to get in">
			{#each room.waiting as one (one.ref)}
				<li class="ui-raised flex items-center gap-2" data-testid="waiting-guest">
					<span class="min-w-0 flex-1 truncate font-semibold">{one.callsign}</span>
					<button
						class="ui-btn small signal"
						type="button"
						onclick={() => send({ type: 'lobby.admit', room: room.id, ref: one.ref })}
						data-testid="admit"
					>
						Admit
					</button>
					<button
						class="ui-btn small"
						type="button"
						onclick={() => send({ type: 'lobby.decline', room: room.id, ref: one.ref })}
						data-testid="decline"
					>
						Decline
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	<h3 class="text-xs tracking-[0.15em] text-mist uppercase">Raised hands</h3>
	{#if hands.length === 0}
		<p class="text-s text-mist">No hands are up.</p>
	{:else}
		<ol class="flex flex-col gap-2" aria-label="Raised hands">
			{#each hands as one, at (one.member)}
				<li class="ui-raised flex items-center gap-2" data-testid="hand">
					<span class="ui-tag hand">{at + 1}</span>
					<span class="min-w-0 flex-1 truncate font-semibold">{one.callsign}</span>
					<button
						class="ui-btn small"
						type="button"
						onclick={() => send({ type: 'hand.dismiss', room: room.id, member: one.member })}
					>
						Lower
					</button>
				</li>
			{/each}
		</ol>
	{/if}

	<h3 class="text-xs tracking-[0.15em] text-mist uppercase">The room</h3>
	<div class="grid grid-cols-2 gap-2">
		<button
			class="ui-btn small"
			type="button"
			aria-pressed={room.locked}
			onclick={() => send({ type: 'room.lock', room: room.id, locked: !room.locked })}
			data-testid="lock"
		>
			<span class="sprite glyph small glyph-lock" aria-hidden="true"></span>{room.locked
				? 'Locked'
				: 'Lock'}
		</button>
		<button
			class="ui-btn small"
			type="button"
			aria-pressed={room.lobby}
			onclick={() => send({ type: 'room.lobby', room: room.id, lobby: !room.lobby })}
			data-testid="lobby"
		>
			{room.lobby ? 'Lobby on' : 'Lobby off'}
		</button>
		<button
			class="ui-btn small"
			type="button"
			onclick={() => {
				send({ type: 'mute.all', room: room.id });
				said = 'Everyone else was asked to mute.';
			}}
			data-testid="mute-all"
		>
			<span class="sprite glyph small glyph-mic-off" aria-hidden="true"></span>Mute everyone
		</button>
		{#if !room.direct}
			<button
				class="ui-btn small"
				type="button"
				disabled={rotating}
				onclick={rotate}
				data-testid="rotate"
			>
				<span class="sprite glyph small glyph-link" aria-hidden="true"></span>New link
			</button>
		{/if}
	</div>
	{#if !room.direct}
		<div class="grid grid-cols-3 gap-2" role="group" aria-label="Mode">
			{#each MODES as mode (mode)}
				<button
					class="ui-btn small choice"
					type="button"
					aria-pressed={room.mode === mode}
					onclick={() => send({ type: 'room.mode', room: room.id, mode })}
					data-testid="mode-{mode}"
				>
					{MODE_NAMES[mode]}
				</button>
			{/each}
		</div>
	{/if}
	{#if room.mode === 'walkie_talkie' && room.floor}
		<div
			class="flex flex-col gap-2 border-t border-bezel/40 pt-3"
			role="group"
			aria-label="Walkie-Talkie floor"
		>
			<h3 class="text-xs tracking-[0.15em] text-mist uppercase">Walkie-Talkie floor</h3>
			<div class="grid grid-cols-2 gap-2">
				<button
					class="ui-btn small choice"
					type="button"
					aria-pressed={room.floor.control === 'single'}
					onclick={() =>
						send({
							type: 'floor.policy',
							room: room.id,
							control: 'single',
							seconds: room.floor?.seconds ?? 60
						})}
					data-testid="floor-single"
				>
					{CONTROL_NAMES.single}
				</button>
				<button
					class="ui-btn small choice"
					type="button"
					aria-pressed={room.floor.control === 'open'}
					onclick={() =>
						send({
							type: 'floor.policy',
							room: room.id,
							control: 'open',
							seconds: room.floor?.seconds ?? 60
						})}
					data-testid="floor-open"
				>
					{CONTROL_NAMES.open}
				</button>
			</div>
			{#if room.floor.control === 'single'}
				<div class="flex flex-col gap-1">
					<p class="text-xs text-mist">Max turn timer</p>
					<div class="grid grid-cols-4 gap-2" role="group" aria-label="Max turn timer">
						{#each FLOOR_SECONDS as seconds (seconds)}
							<button
								class="ui-btn small choice font-mono"
								type="button"
								aria-pressed={room.floor.seconds === seconds}
								onclick={() =>
									send({ type: 'floor.policy', room: room.id, control: 'single', seconds })}
								data-testid="floor-seconds-{seconds}"
							>
								{seconds}s
							</button>
						{/each}
					</div>
				</div>
				{#if otherHolder}
					<button
						class="ui-btn small transmit"
						type="button"
						onclick={() => {
							if (onBreakIn) onBreakIn();
							else send({ type: 'floor.break_in', room: room.id });
							said = `Took the floor from ${otherHolder.callsign}.`;
						}}
						data-testid="floor-break-in"
					>
						Priority break-in ({otherHolder.callsign})
					</button>
				{/if}
			{/if}
		</div>
	{/if}
	{#if said}
		<p class="text-s text-mist" role="status" data-testid="host-said">{said}</p>
	{/if}
</section>
