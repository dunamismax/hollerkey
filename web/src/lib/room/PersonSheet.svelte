<script lang="ts">
	// One person in the room, opened from the member strip (P3.3a): their
	// volume here (0 to 200%), a mute on this device, a block (audio stops both
	// ways at the voice service, P2.5a) and a report of what they said; and for
	// the room's host, their hand, an ask to unmute, the host handed to them,
	// and removing them from the room (P2.4). Nothing here is ever text a
	// person types (D-1).
	import type * as p from '#lib/protocol-v1.ts';

	interface Props {
		roomId: string;
		member: p.RoomMember;
		/** Their place in the raised-hand queue, from 1; null with their hand down. */
		hand: number | null;
		/** The viewer is the room's host. */
		host: boolean;
		/** The viewer's own voice: their volume and mute here, when in voice. */
		volume: number;
		muted: boolean;
		blocked: boolean;
		/** A Drop a Line call stays as it is: no host is handed on. */
		direct: boolean;
		onVolume: (volume: number) => void;
		onMute: () => void;
		onBlock: (blocked: boolean) => Promise<void>;
		onReport: () => Promise<void>;
		send: (message: p.ClientMessage) => void;
		onClose: () => void;
	}

	let {
		roomId,
		member,
		hand,
		host,
		volume,
		muted,
		blocked,
		direct,
		onVolume,
		onMute,
		onBlock,
		onReport,
		send,
		onClose
	}: Props = $props();

	let confirming = $state<'report' | 'kick' | null>(null);
	let said = $state<string | null>(null);
	let busy = $state(false);
	const percent = $derived(Math.round(volume * 100));

	async function act(work: () => Promise<void>, done: string): Promise<void> {
		busy = true;
		try {
			await work();
			said = done;
		} catch (error) {
			said = error instanceof Error ? error.message : 'That did not work: try again.';
		} finally {
			busy = false;
			confirming = null;
		}
	}

	function kick(): void {
		send({ type: 'member.kick', room: roomId, member: member.member });
	}
</script>

<section
	class="ui-panel fixed inset-x-4 top-16 z-20 mx-auto flex max-h-[calc(100svh-5rem)] max-w-[440px] flex-col gap-3 overflow-y-auto"
	aria-label={member.callsign}
	data-testid="person-sheet"
	tabindex="-1"
>
	<div class="flex items-center justify-between gap-2">
		<h2 class="truncate text-m font-semibold text-paper">{member.callsign}</h2>
		<button class="ui-btn small" type="button" onclick={onClose} data-testid="person-close">
			Close
		</button>
	</div>
	{#if hand !== null}
		<p class="text-s text-amber">Hand raised, {hand === 1 ? 'first' : `number ${hand}`} in line.</p>
	{/if}
	<label class="flex flex-col gap-1 text-s text-mist">
		<span class="flex justify-between"><span>Volume here</span><span>{percent}%</span></span>
		<input
			class="ui-range"
			type="range"
			min="0"
			max="200"
			step="5"
			value={percent}
			oninput={(event) => onVolume(Number(event.currentTarget.value) / 100)}
			data-testid="person-volume"
		/>
	</label>
	<div class="grid grid-cols-2 gap-2">
		<button
			class="ui-btn small"
			type="button"
			aria-pressed={muted}
			onclick={onMute}
			data-testid="person-mute"
		>
			{muted ? 'Unmute here' : 'Mute here'}
		</button>
		<button
			class="ui-btn small"
			type="button"
			aria-pressed={blocked}
			disabled={busy}
			onclick={() =>
				act(
					() => onBlock(!blocked),
					blocked ? 'Unblocked.' : 'Blocked: neither of you hears the other.'
				)}
			data-testid="person-block"
		>
			{blocked ? 'Unblock' : 'Block'}
		</button>
	</div>
	{#if confirming === 'report'}
		<div class="ui-well flex flex-col gap-2">
			<p class="text-s text-paper">
				Report what {member.callsign} said? Nothing was recorded: the report names them and this room.
				Reports from three people in three rooms silence someone for a day.
			</p>
			<div class="flex gap-2">
				<button
					class="ui-btn small transmit"
					type="button"
					disabled={busy}
					onclick={() => act(onReport, 'Reported. Thank you.')}
					data-testid="person-report-confirm"
				>
					Report
				</button>
				<button class="ui-btn small" type="button" onclick={() => (confirming = null)}>
					Cancel
				</button>
			</div>
		</div>
	{:else}
		<button
			class="ui-btn small"
			type="button"
			onclick={() => (confirming = 'report')}
			data-testid="person-report"
		>
			Report
		</button>
	{/if}
	{#if host}
		<h3 class="text-xs tracking-[0.15em] text-mist uppercase">As host</h3>
		<div class="grid grid-cols-2 gap-2">
			{#if hand !== null}
				<button
					class="ui-btn small"
					type="button"
					onclick={() => send({ type: 'hand.dismiss', room: roomId, member: member.member })}
					data-testid="person-lower-hand"
				>
					Lower hand
				</button>
			{/if}
			<button
				class="ui-btn small"
				type="button"
				onclick={() => {
					send({ type: 'unmute.ask', room: roomId, member: member.member });
					said = `Asked ${member.callsign} to unmute.`;
				}}
				data-testid="person-ask-unmute"
			>
				Ask to unmute
			</button>
			{#if !direct}
				<button
					class="ui-btn small"
					type="button"
					onclick={() => send({ type: 'host.transfer', room: roomId, member: member.member })}
					data-testid="person-make-host"
				>
					Make host
				</button>
			{/if}
		</div>
		{#if confirming === 'kick'}
			<div class="ui-well flex flex-col gap-2">
				<p class="text-s text-paper">
					Remove {member.callsign}? They leave the room and its encryption at once, and cannot come
					back while it runs.
				</p>
				<div class="flex gap-2">
					<button
						class="ui-btn small transmit"
						type="button"
						onclick={kick}
						data-testid="person-kick-confirm"
					>
						Remove
					</button>
					<button class="ui-btn small" type="button" onclick={() => (confirming = null)}>
						Cancel
					</button>
				</div>
			</div>
		{:else}
			<button
				class="ui-btn small transmit"
				type="button"
				onclick={() => (confirming = 'kick')}
				data-testid="person-kick"
			>
				Remove from room
			</button>
		{/if}
	{/if}
	{#if said}
		<p class="text-s text-mist" role="status" data-testid="person-said">{said}</p>
	{/if}
</section>
