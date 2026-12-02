<script lang="ts">
	// A room's link (P3.1) and its Walkie-Talkie screen (P3.2): the page an
	// invite opens, and where the console sends the room's maker. It makes the
	// guest if this browser has none, joins the room through the invite on the
	// room socket (or by the room's id after a reload, once the room admitted
	// the guest), and puts its voice on the air: end-to-end encrypted (D-2),
	// through RoomVoice (#lib/room/voice.svelte.ts).
	//
	// On a phone the screen fits 100svh with nothing to scroll, and the talk key
	// and the controls under the thumb never move: the status line, the meter
	// and the member strip keep their size whoever joins, talks or leaves (D-10).
	// The key is held to talk, slid up to latch, or (a setting) tapped on and
	// off; Space and V hold it from a keyboard. A Call or a Meeting made from
	// the console opens here too, with a mute key in the talk key's place (their
	// full screen is P3.3).
	//
	// A Room Secret in the fragment (`#k=`), or a passphrase typed here, is read
	// in this page alone and never sent anywhere: the server sees the code in
	// the path, never the fragment (D-2).
	//
	// Invite (P2.2, its sheet P3.4's: InviteSheet.svelte) shows the room's link
	// as a QR code drawn on this device, with or without its fragment, copies
	// or shares it, makes a spoken channel code and links with limits, and
	// saves the room to this browser's channel dial (P2.5b). Dial switches to
	// another saved channel from here. Code opens the Safety Verification Sheet
	// (SafetySheet.svelte), which opens by itself when a stranger holds the
	// room's keys.
	//
	// Moderation (P2.4): with the room's waiting lobby on, the page waits here
	// for the host to let it in; a kick or a turned-down knock says so; the
	// host's mute all mutes the microphone (or lets go of the key), and an
	// unmute asked is only a notice: nothing unmutes without the person's own
	// gesture.
	//
	// P3.3a: a member in the strip opens their sheet (volume, mute here, block,
	// report; for the host, their hand, an ask to unmute, the host handed on,
	// a kick), Hand raises and lowers the guest's own, and the host's Host
	// button opens the room's controls (the lobby, hands, lock, mute everyone,
	// the mode, a new link).
	//
	// P3.5: the keyboard. Space or V talks, M mutes, D deafens (RoomVoice), H
	// raises and lowers the hand, I opens Invite; a sheet opened takes the
	// keyboard, and Escape (or its Close) gives it back to what opened it. A
	// screen reader hears the room's events (spoken.ts) in a log of their own.
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onDestroy, onMount, tick as settled, untrack } from 'svelte';
	import type * as p from '#lib/protocol-v1.ts';
	import { block, relations, report, rotateInvites, session, unblock } from '#lib/room/client.ts';
	import HostSheet from '#lib/room/HostSheet.svelte';
	import InviteSheet from '#lib/room/InviteSheet.svelte';
	import PeopleSheet from '#lib/room/PeopleSheet.svelte';
	import PersonSheet from '#lib/room/PersonSheet.svelte';
	import QualityLamp from '#lib/room/QualityLamp.svelte';
	import { readDial, relinkPreset, type Dial } from '#lib/room/presets.ts';
	import SafetySheet from '#lib/room/SafetySheet.svelte';
	import VoiceSettingsFields from '#lib/room/VoiceSettingsFields.svelte';
	import { RoomSocket, socketUrl } from '#lib/room/socket.ts';
	import { SAFETY_WORDS, Speakers, spokenEvents } from '#lib/room/spoken.ts';
	import { editable, RoomVoice } from '#lib/room/voice.svelte.ts';
	import {
		callout as calloutOf,
		hereCount,
		keyLabel as keyLabelOf,
		memberBadge,
		roomKind
	} from '#lib/room/words.ts';
	import { readFragment } from '#lib/voice/psk.ts';

	/** Why the page is no longer in the room, as the person reads it. */
	const LEFT_WORDS: Record<string, string> = {
		kicked: 'The host removed you from this room.',
		declined: 'The host did not let you in.',
		closed: 'This room has closed.'
	};

	// How far up the key a finger slides to latch it, in CSS pixels.
	const LATCH_PX = 56;
	// The timer ring's circumference in its own units (r = 48).
	const RING = 2 * Math.PI * 48;

	let me = $state<p.SessionResponse | null>(null);
	let room = $state<p.RoomState | null>(null);
	let failure = $state<string | null>(null);
	/** The room's name while the page waits in its lobby for the host (P2.4). */
	let waiting = $state<string | null>(null);
	/** What the host asked, for a few seconds. */
	let hostNote = $state<string | null>(null);
	let hostNoteTimer: ReturnType<typeof setTimeout> | null = null;
	/** The member whose sheet is open, by number. */
	let personOpen = $state<number | null>(null);
	let hostOpen = $state(false);
	/** Whom this guest blocked, by reference. */
	let blocked = $state<string[]>([]);
	/** The room's link after the host made a new one, its fragment kept; null for this page's own. */
	let currentLink = $state<string | null>(null);
	let lost = $state(false);
	let secret = $state<'none' | 'secret' | 'invalid'>('none');
	let passphrase = $state('');
	let passphraseOpen = $state(false);
	let quickCopied = $state(false);
	let codeOpen = $state(false);
	let inviteOpen = $state(false);
	let shareLink = $state('');
	/** This browser's channel dial (P2.5b), for switching to another saved channel. */
	let dial = $state<Dial>([]);
	let dialOpen = $state(false);
	/** The settings drawer (P3.4): voice's settings, applied at once. */
	let settingsOpen = $state(false);
	/** Everyone at once (P3.3b). */
	let peopleOpen = $state(false);
	/** What a screen reader has heard of the room, the newest last (P3.5). */
	let spoken = $state<{ id: number; text: string }[]>([]);
	let spokenId = 0;
	const speakers = new Speakers();
	/** The sheets open from a control, the latest last, with what opened each. */
	let openers: { sheet: Sheet; from: HTMLElement | null }[] = [];
	let now = $state(Date.now());
	let socket: RoomSocket | null = null;
	let tried: 'invite' | 'id' | null = null;
	let pointer: { id: number; y: number; unlatch: boolean } | null = null;
	let tick: ReturnType<typeof setInterval> | null = null;

	const voice = new RoomVoice();

	/** The sheets over the room, each by the test id of its root. */
	const SHEETS = {
		host: 'host-sheet',
		person: 'person-sheet',
		invite: 'invite-sheet',
		settings: 'settings-sheet',
		people: 'people-sheet',
		dial: 'dial-sheet',
		code: 'safety-sheet'
	} as const;
	type Sheet = keyof typeof SHEETS;

	const code = $derived(page.params.code ?? '');
	const stored = () => `hollerkey.room.${code}`;
	const walkie = $derived(room?.mode === 'walkie_talkie');
	const floor = $derived(room?.floor ?? null);

	const members = $derived(
		(room?.members ?? []).map((member) => {
			const you = member.ref === me?.ref;
			return {
				...member,
				you,
				host: member.member === room?.host,
				holder: floor?.holder === member.member,
				voice: voice.member(member, you)
			};
		})
	);
	const holder = $derived(members.find((member) => member.holder) ?? null);
	/** The strip: in a larger room, whoever is on the air comes first (P3.3b). */
	const strip = $derived(
		members.length <= 6
			? members
			: [...members].sort(
					(a, b) =>
						Number(b.holder || (b.voice?.speaking ?? false)) -
						Number(a.holder || (a.voice?.speaking ?? false))
				)
	);
	const mine = $derived(members.find((member) => member.you) ?? null);
	const amHost = $derived(mine?.host ?? false);
	const alone = $derived(room !== null && members.length === 1);
	const stageMembers = $derived(
		[...members].sort((a, b) => {
			const aSpeak = Number(a.voice?.speaking ?? false);
			const bSpeak = Number(b.voice?.speaking ?? false);
			if (bSpeak !== aSpeak) return bSpeak - aSpeak;
			const aHand = room?.hands.indexOf(a.member) ?? -1;
			const bHand = room?.hands.indexOf(b.member) ?? -1;
			if (aHand >= 0 !== bHand >= 0) return aHand >= 0 ? -1 : 1;
			if (aHand >= 0 && bHand >= 0 && aHand !== bHand) return aHand - bHand;
			return Number(b.host) - Number(a.host);
		})
	);
	const stageGrid = $derived(
		stageMembers.length <= 2
			? 'grid w-full grid-cols-1 gap-3 sm:grid-cols-2'
			: stageMembers.length <= 4
				? 'grid w-full grid-cols-2 gap-3'
				: stageMembers.length <= 8
					? 'grid w-full grid-cols-2 gap-2.5 sm:grid-cols-3'
					: 'grid w-full grid-cols-2 gap-2 sm:grid-cols-4'
	);
	const canHostBreakIn = $derived(
		amHost && walkie && floor?.control === 'single' && holder !== null && !holder.you
	);
	const handRaised = $derived(mine !== null && (room?.hands.includes(mine.member) ?? false));
	const person = $derived(
		personOpen === null ? null : (members.find((one) => one.member === personOpen) ?? null)
	);
	/** A member's place in the raised-hand queue, from 1, or null. */
	const handOf = (number: number): number | null => {
		const at = room?.hands.indexOf(number) ?? -1;
		return at < 0 ? null : at + 1;
	};
	const speaker = $derived(
		holder ?? members.find((member) => !member.you && member.voice?.speaking) ?? null
	);

	// The lamps and the line above the key.
	const transmitting = $derived(voice.live);
	const receiving = $derived(
		!transmitting && (voice.receiving || (holder !== null && !holder.you))
	);
	const busy = $derived(voice.talk === 'busy');
	const standby = $derived(voice.inVoice && !transmitting && !receiving && !busy);
	const callout = $derived(
		room
			? calloutOf({
					transmitting,
					busy,
					holder: holder?.callsign ?? null,
					speaker: speaker?.callsign ?? null,
					joining: voice.busy,
					walkie,
					open: floor?.control === 'open',
					inVoice: voice.inVoice,
					listening: voice.mode === 'listen'
				})
			: ''
	);

	// The key itself.
	const keyState = $derived(transmitting ? 'tx' : busy ? 'busy' : receiving ? 'rx' : undefined);
	const keyLabel = $derived(
		keyLabelOf({
			inVoice: voice.inVoice,
			joining: voice.busy,
			walkie,
			listening: voice.mode === 'listen',
			selfMuted: voice.selfMuted,
			deafened: voice.deafened,
			transmitting,
			latched: voice.latched,
			busy,
			waiting: voice.talk === 'waiting',
			toggle: voice.settings.talkKey === 'toggle'
		})
	);

	// The floor timer's ring: what is left of the holder's turn.
	const left = $derived(
		voice.floorEnds === null ? null : Math.max(0, Math.ceil((voice.floorEnds - now) / 1000))
	);
	const ringOffset = $derived(
		left === null || !floor || floor.control === 'open'
			? RING
			: RING * (1 - Math.min(1, left / floor.seconds))
	);
	const meter = $derived(Array.from({ length: 12 }, (_, i) => i < voice.level));
	const codeWords = $derived(voice.code ?? []);
	/** The other channels on the dial: this one is where the page already is. */
	const channels = $derived(
		dial.flatMap((preset, slot) =>
			preset && preset.link.split('#')[0] !== `/r/${code}` ? [{ ...preset, slot }] : []
		)
	);

	// A stranger in the room's keys opens the safety sheet with its warning.
	$effect(() => {
		if (voice.strangers) codeOpen = true;
	});

	// The safety events, said once each: a stranger, all clear again, the code changed.
	let strangersSaid = false;
	let codeSaid: string | null = null;
	$effect(() => {
		const strangers = voice.strangers;
		const words = voice.code?.join(' ') ?? null;
		if (strangers !== strangersSaid) {
			say(strangers ? SAFETY_WORDS.strangers : SAFETY_WORDS.clear);
			strangersSaid = strangers;
		}
		if (words !== null && codeSaid !== null && words !== codeSaid) say(SAFETY_WORDS.changed);
		codeSaid = words;
	});

	// Who began speaking where the floor names nobody: a Call, a Meeting, Open PTT.
	$effect(() => {
		if (!voice.inVoice) {
			speakers.reset();
			return;
		}
		if (floor && floor.control !== 'open') return;
		const line = speakers.next(
			members.filter((one) => !one.you && (one.voice?.speaking ?? false)),
			Date.now()
		);
		if (line) say(line);
	});

	onMount(() => {
		const fragment = readFragment(location.hash);
		secret = fragment.kind;
		voice.setSecret(
			fragment.kind === 'secret' ? { kind: 'link', secret: fragment.secret } : fragment
		);
		tick = setInterval(() => (now = Date.now()), 250);
		try {
			dial = readDial(localStorage);
		} catch {
			// No dial in this browser.
		}
		void enter();
	});

	onDestroy(() => {
		if (tick) clearInterval(tick);
		if (hostNoteTimer) clearTimeout(hostNoteTimer);
		voice.destroy();
		socket?.close();
	});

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
			// Whom this guest blocked, for the person sheet; the page works without it.
			relations()
				.then((kept) => {
					blocked = kept.relations.filter((one) => one.kind === 'block').map((one) => one.ref);
				})
				.catch(() => {});
			socket = await RoomSocket.open(socketUrl(location), { message: heard, closed });
			voice.connect((message) => socket?.send(message));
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
		voice.heard(message);
		switch (message.type) {
			case 'room': {
				const before = room?.waiting.length ?? 0;
				if (me) say(...spokenEvents(room, message.room, me.ref));
				room = message.room;
				failure = null;
				waiting = null;
				// The host hears of each new knock.
				const knocks = message.room.waiting;
				if (knocks.length > before)
					note(`${knocks[knocks.length - 1].callsign} is waiting to get in.`);
				if (!amHost) hostOpen = false;
				if (me) voice.setRoom(message.room, me.ref);
				try {
					sessionStorage.setItem(stored(), message.room.id);
				} catch {
					// Kept for the page's life alone.
				}
				return;
			}
			case 'floor.state':
				if (room && message.room === room.id) {
					const next = { ...room, floor: message.floor };
					if (me) say(...spokenEvents(room, next, me.ref));
					room = next;
				}
				return;
			case 'guest':
				if (me) me = { ...me, callsign: message.callsign };
				return;
			case 'waiting':
				waiting = message.name;
				failure = null;
				return;
			case 'left':
				if ((room && message.room === room.id) || waiting !== null) {
					room = null;
					waiting = null;
					failure = LEFT_WORDS[message.reason] ?? 'You are no longer in this room.';
				}
				return;
			case 'muted':
				// The host's mute all: the microphone goes off here. It never comes back on by itself.
				if (room && message.room === room.id) {
					if (walkie) voice.lift();
					else if (voice.inVoice && !voice.selfMuted) voice.toggleSelfMute();
					note('The host muted everyone.');
				}
				return;
			case 'unmute.asked':
				if (room && message.room === room.id) {
					note('The host asks you to unmute. Your microphone stays off until you turn it on.');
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

	/** Lines for the room's log, which a screen reader reads as they come. */
	function say(...lines: string[]): void {
		if (lines.length === 0) return;
		const before = untrack(() => spoken);
		spoken = [...before, ...lines.map((text) => ({ id: ++spokenId, text }))].slice(-6);
	}

	function note(text: string): void {
		hostNote = text;
		if (hostNoteTimer) clearTimeout(hostNoteTimer);
		hostNoteTimer = setTimeout(() => (hostNote = null), 8000);
	}

	function closed(): void {
		lost = true;
		voice.socketLost();
	}

	function isOpen(sheet: Sheet): boolean {
		switch (sheet) {
			case 'host':
				return hostOpen;
			case 'person':
				return personOpen !== null;
			case 'invite':
				return inviteOpen;
			case 'settings':
				return settingsOpen;
			case 'people':
				return peopleOpen;
			case 'dial':
				return dialOpen;
			case 'code':
				return codeOpen;
		}
	}

	function setOpen(sheet: Sheet, on: boolean): void {
		switch (sheet) {
			case 'host':
				hostOpen = on;
				return;
			case 'person':
				if (!on) personOpen = null;
				return;
			case 'invite':
				inviteOpen = on;
				// The link as this page holds it, its Room Secret's fragment included: drawn here, sent nowhere.
				if (on) shareLink = currentLink ?? location.href;
				return;
			case 'settings':
				settingsOpen = on;
				// The devices' names, once the browser has given a microphone.
				if (on) void voice.listDevices();
				return;
			case 'people':
				peopleOpen = on;
				return;
			case 'dial':
				dialOpen = on;
				return;
			case 'code':
				codeOpen = on;
				return;
		}
	}

	/** Opens a sheet, which takes the keyboard; `from` gets it back when the sheet closes. */
	function openSheet(sheet: Sheet, from: EventTarget | null): void {
		setOpen(sheet, true);
		const active = document.activeElement;
		const opener =
			from instanceof HTMLElement
				? from
				: active instanceof HTMLElement && active !== document.body
					? active
					: null;
		openers = [...openers.filter((one) => one.sheet !== sheet), { sheet, from: opener }];
		void settled().then(() =>
			document
				.querySelector<HTMLElement>(`[data-testid="${SHEETS[sheet]}"]`)
				?.focus({ preventScroll: true })
		);
	}

	/** Closes a sheet, giving the keyboard back to what opened it if the sheet had it. */
	function closeSheet(sheet: Sheet): void {
		const sheetEl = document.querySelector(`[data-testid="${SHEETS[sheet]}"]`);
		const had = sheetEl?.contains(document.activeElement) ?? false;
		setOpen(sheet, false);
		const opener = openers.find((one) => one.sheet === sheet)?.from ?? null;
		openers = openers.filter((one) => one.sheet !== sheet);
		void settled().then(() => {
			const active = document.activeElement;
			const lost = had || !active || active === document.body;
			if (lost && opener?.isConnected) opener.focus({ preventScroll: true });
		});
	}

	function toggleSheet(sheet: Sheet, from: EventTarget | null): void {
		if (isOpen(sheet)) closeSheet(sheet);
		else openSheet(sheet, from);
	}

	function openPerson(member: number, from: EventTarget | null): void {
		personOpen = member;
		openSheet('person', from);
	}

	/** The host retires every link for a new one; the Invite panel shows it from now on. */
	async function newLink(): Promise<string> {
		if (!room) return 'You are not in a room.';
		const made = await rotateInvites(room.id, false);
		const before = new URL(currentLink ?? location.href).pathname;
		currentLink = `${location.origin}${made.path}${location.hash}`;
		// The dial follows: its old link no longer works.
		try {
			relinkPreset(localStorage, before, made.path);
			dial = readDial(localStorage);
		} catch {
			// No dial in this browser.
		}
		return 'A new link is made: the old ones no longer work. Invite shows the new one.';
	}

	function toggleHand(): void {
		if (!room) return;
		socket?.send({ type: handRaised ? 'hand.lower' : 'hand.raise', room: room.id });
	}

	// The room's own keys: Escape closes every sheet, the latest's opener getting
	// the keyboard back; H the hand, I Invite. Never while typing in a field.
	function roomKeys(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			const open = (Object.keys(SHEETS) as Sheet[]).filter(isOpen);
			const order = [
				...openers.map((one) => one.sheet).filter((sheet) => open.includes(sheet)),
				...open.filter((sheet) => !openers.some((one) => one.sheet === sheet))
			].reverse();
			for (const sheet of order) closeSheet(sheet);
			return;
		}
		if (!room || editable(event.target) || event.repeat) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const key = event.key.toLowerCase();
		if (key === 'h') {
			event.preventDefault();
			toggleHand();
		} else if (key === 'i') {
			event.preventDefault();
			toggleSheet('invite', null);
		}
	}

	/** Out of the room for good: its voice, its socket, and the id this tab kept. */
	function depart(): void {
		voice.leave();
		if (room) socket?.send({ type: 'leave', room: room.id });
		try {
			sessionStorage.removeItem(stored());
		} catch {
			// Nothing kept.
		}
	}

	async function leave(): Promise<void> {
		depart();
		await goto(resolve('/'));
	}

	/** Turn the dial: leave this room for another saved channel, as a radio does. */
	function tune(link: string): void {
		depart();
		// A whole new page: this one's room, voice and socket are done with. The
		// link is this site's /r/ path, checked as the dial was read, with its fragment.
		location.assign(link);
	}

	function joinVoice(withMic: boolean): void {
		if (secret === 'none' && passphrase.trim() !== '') {
			voice.setSecret({ kind: 'passphrase', phrase: passphrase });
		}
		void voice.join(withMic);
	}

	async function copyRoomLink(): Promise<void> {
		try {
			await navigator.clipboard.writeText(currentLink ?? location.href);
			quickCopied = true;
			setTimeout(() => (quickCopied = false), 2000);
		} catch {
			openSheet('invite', null);
		}
	}

	// The key: a press, a slide up to latch, a release; or a tap in toggle mode.
	function keyDown(event: PointerEvent): void {
		if (event.button !== 0) return;
		if (!voice.inVoice) return;
		if (!walkie) return;
		event.preventDefault();
		(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
		if (voice.latched || voice.settings.talkKey === 'toggle') {
			const on = voice.latched || voice.talk === 'transmitting' || voice.talk === 'waiting';
			pointer = { id: event.pointerId, y: event.clientY, unlatch: on };
			if (on) voice.lift();
			else voice.latch();
			return;
		}
		pointer = { id: event.pointerId, y: event.clientY, unlatch: false };
		voice.press();
	}

	function keyMove(event: PointerEvent): void {
		if (!pointer || pointer.id !== event.pointerId || pointer.unlatch) return;
		if (!voice.latched && pointer.y - event.clientY > LATCH_PX) voice.latch();
	}

	function keyUp(event: PointerEvent): void {
		if (!pointer || pointer.id !== event.pointerId) return;
		pointer = null;
		if (!voice.latched) voice.lift();
	}

	function keyClick(): void {
		if (!voice.inVoice) {
			joinVoice(true);
			return;
		}
		if (!walkie && voice.mode === 'talk') voice.toggleSelfMute();
	}

	function badge(member: (typeof members)[number]): string | null {
		return memberBadge(member.voice?.state ?? null);
	}
</script>

<svelte:head>
	<title>{room ? `${room.name} · HollerKey` : 'HollerKey'}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<svelte:window
	onkeydown={(event) => {
		roomKeys(event);
		voice.keydown(event);
	}}
	onkeyup={voice.keyup}
/>

<main
	class="mx-auto grid h-svh max-w-[720px] grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto_auto] gap-3 overflow-hidden px-4 py-3 sm:px-6 sm:py-6"
	data-phase={voice.phase}
	data-talk={voice.talk}
>
	<header class="flex items-center justify-between gap-3">
		<a class="flex items-center gap-2 text-m font-semibold text-paper" href={resolve('/')}>
			<span class="sprite mark" aria-hidden="true"></span><span class="sr-only sm:not-sr-only">
				HollerKey
			</span>
		</a>
		{#if room}
			<div class="flex min-w-0 items-center gap-2">
				<h1 class="ui-lcd amber truncate text-m">{room.name}</h1>
				{#if secret === 'secret' || voice.hasSecret}
					<span class="ui-tag amber" title="Locked with a Room Secret">
						<span class="sprite glyph small glyph-lock" aria-hidden="true"></span><span
							class="sr-only"
						>
							Room Secret
						</span>
					</span>
				{/if}
			</div>
		{/if}
		<div class="flex flex-none gap-2">
			{#if room && amHost}
				<button
					class="ui-btn small"
					type="button"
					aria-expanded={hostOpen}
					onclick={(event) => toggleSheet('host', event.currentTarget)}
					data-testid="host-toggle"
				>
					Host{#if room.waiting.length > 0}<span class="ui-tag amber" data-testid="host-waiting">
							{room.waiting.length}
						</span>{/if}
				</button>
			{/if}
			{#if room && channels.length > 0}
				<button
					class="ui-btn small"
					type="button"
					aria-expanded={dialOpen}
					aria-controls="dial"
					onclick={(event) => toggleSheet('dial', event.currentTarget)}
					data-testid="dial-toggle"
				>
					Dial
				</button>
			{/if}
			{#if room}
				{#if alone}
					<button
						class="ui-btn small hidden sm:inline-flex"
						type="button"
						onclick={copyRoomLink}
						data-testid="quick-copy"
					>
						{quickCopied ? 'Copied' : 'Copy link'}
					</button>
				{/if}
				<button
					class={alone ? 'ui-btn small amber' : 'ui-btn small'}
					type="button"
					aria-expanded={inviteOpen}
					aria-controls="invite"
					onclick={(event) => toggleSheet('invite', event.currentTarget)}
					data-testid="invite-toggle"
				>
					<span class="sprite glyph small glyph-link" aria-hidden="true"></span>Invite
				</button>
			{/if}
			<button class="ui-btn small" type="button" onclick={leave}>Leave</button>
		</div>
	</header>
	{#if hostOpen && room && amHost}
		<HostSheet
			{room}
			myMember={mine?.member ?? null}
			send={(message) => socket?.send(message)}
			onBreakIn={() => {
				voice.breakIn();
				if (voice.inVoice) closeSheet('host');
			}}
			onRotate={newLink}
			onClose={() => closeSheet('host')}
		/>
	{/if}
	{#if person && room}
		<PersonSheet
			roomId={room.id}
			member={person}
			hand={handOf(person.member)}
			host={amHost}
			volume={voice.volumeOf(person.ref)}
			muted={voice.isMuted(person.ref)}
			blocked={blocked.includes(person.ref)}
			direct={room.direct}
			onVolume={(volume) => voice.setVolume(person.ref, volume)}
			onMute={() => voice.toggleMute(person.ref)}
			onBlock={async (on) => {
				const ref = person.ref;
				if (on) await block(ref);
				else await unblock(ref);
				blocked = on ? [...blocked, ref] : blocked.filter((one) => one !== ref);
			}}
			onReport={() => report(room?.id ?? '', person.ref)}
			send={(message) => {
				socket?.send(message);
				if (message.type === 'member.kick' || message.type === 'host.transfer')
					closeSheet('person');
			}}
			onClose={() => closeSheet('person')}
		/>
	{/if}
	{#if inviteOpen && room}
		<InviteSheet
			{room}
			link={currentLink ?? shareLink}
			secret={secret === 'secret'}
			host={amHost}
			onRotate={newLink}
			onDialChange={() => {
				try {
					dial = readDial(localStorage);
				} catch {
					// No dial in this browser.
				}
			}}
			onClose={() => closeSheet('invite')}
		/>
	{/if}
	{#if settingsOpen && room}
		<section
			id="room-settings"
			class="ui-panel fixed inset-x-4 top-16 z-20 mx-auto flex max-h-[calc(100svh-5rem)] max-w-[440px] flex-col gap-3 overflow-y-auto"
			aria-label="Settings"
			tabindex="-1"
			data-testid="settings-sheet"
		>
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Audio settings</h2>
				<button class="ui-btn small" type="button" onclick={() => closeSheet('settings')}>
					Close
				</button>
			</div>
			<p class="text-s text-mist">Each change applies at once, and stays in this browser.</p>
			{#if voice.inVoice && room.mode === 'meeting'}
				<button
					class="ui-btn small self-start"
					type="button"
					aria-pressed={voice.mode === 'listen'}
					onclick={() => (voice.mode === 'listen' ? voice.speak() : voice.listenOnly())}
					data-testid="listen-toggle"
				>
					<span class="sprite glyph small glyph-listen" aria-hidden="true"></span>{voice.mode ===
					'listen'
						? 'Use microphone'
						: 'Switch to listen only'}
				</button>
			{/if}
			<VoiceSettingsFields {voice} onBeep={voice.inVoice ? () => voice.beep() : undefined} />
			<a class="ui-btn small self-start" href={resolve('/settings')}>
				All settings, the microphone check and your identity
			</a>
		</section>
	{/if}
	{#if codeOpen && voice.inVoice}
		<SafetySheet
			words={codeWords}
			group={voice.group}
			telemetry={voice.telemetry}
			members={room?.members ?? []}
			secret={voice.secretKind}
			strangers={voice.strangers}
			onClose={() => closeSheet('code')}
		/>
	{/if}
	{#if peopleOpen && room}
		<PeopleSheet
			people={members}
			hands={room.hands}
			capacity={room.capacity}
			spatial={voice.settings.spatial}
			inVoice={voice.inVoice}
			{badge}
			onSpatial={(on) => voice.set('spatial', on)}
			onOpen={(member) => {
				// The person's sheet gives the keyboard back to what opened Everyone.
				const from = openers.find((one) => one.sheet === 'people')?.from ?? null;
				peopleOpen = false;
				openers = openers.filter((one) => one.sheet !== 'people');
				openPerson(member, from);
			}}
			onClose={() => closeSheet('people')}
		/>
	{/if}
	{#if dialOpen && room}
		<section
			id="dial"
			class="ui-panel fixed inset-x-4 top-16 z-20 mx-auto flex max-h-[calc(100svh-5rem)] max-w-[440px] flex-col gap-3 overflow-y-auto"
			aria-label="Channel dial"
			tabindex="-1"
			data-testid="dial-sheet"
		>
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-xs tracking-[0.15em] text-mist uppercase">Channel dial</h2>
				<button class="ui-btn small" type="button" onclick={() => closeSheet('dial')}>Close</button>
			</div>
			<p class="text-s text-mist">Tuning to another channel leaves this one.</p>
			<ul class="grid grid-cols-2 gap-2">
				{#each channels as preset (preset.slot)}
					<li>
						<button
							class="ui-btn small w-full justify-start"
							type="button"
							onclick={() => tune(preset.link)}
							data-testid="dial-preset"
						>
							<span class="flex min-w-0 flex-col items-start">
								<span class="font-mono text-xs text-amber">CH {preset.slot + 1}</span>
								<span class="w-full truncate">{preset.label}</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<!-- The status line: lamps, unified Encrypted · Signal pill, and who is on the air.
	     Fixed height: it never pushes the key or the speaker stage. -->
	<section
		class="ui-panel @container flex h-[88px] flex-col justify-center gap-2"
		aria-label="Status"
	>
		<div
			class="flex items-center gap-1.5 text-xs tracking-[0.08em] text-mist uppercase @min-[23rem]:gap-3.5 @min-[23rem]:tracking-[0.15em]"
			data-testid="lamps"
		>
			<span class="flex items-center gap-1 @min-[23rem]:gap-1.5" data-testid="lamp-tx">
				<span class={transmitting ? 'ui-lamp tx lit' : 'ui-lamp'}></span>TX
			</span>
			<span class="flex items-center gap-1 @min-[23rem]:gap-1.5" data-testid="lamp-rx">
				<span class={receiving ? 'ui-lamp rx lit' : 'ui-lamp'}></span>RX
			</span>
			<span class="flex items-center gap-1 @min-[23rem]:gap-1.5">
				<span class={standby ? 'ui-lamp standby' : 'ui-lamp'}></span>Standby
			</span>
			<span class="flex items-center gap-1 @min-[23rem]:gap-1.5">
				<span class={busy ? 'ui-lamp busy lit' : 'ui-lamp'}></span>Busy
			</span>
			{#if voice.inVoice}
				<button
					class={voice.strangers
						? 'ui-tag tx ml-auto flex-none cursor-pointer animate-blink'
						: 'ui-tag rx ml-auto flex-none cursor-pointer'}
					type="button"
					aria-expanded={codeOpen}
					aria-controls="safety-code"
					onclick={(event) => toggleSheet('code', event.currentTarget)}
					data-testid="safety-toggle"
				>
					<span class="sprite glyph small glyph-shield" aria-hidden="true"></span>
					<span
						class="truncate normal-case tracking-normal @max-[19rem]:sr-only"
						data-testid="quality"
					>
						{#if voice.strangers}
							Alert
						{:else if voice.quality}
							<span class="@max-[26rem]:sr-only">Encrypted ·</span>
							{voice.quality}
						{:else}
							Encrypted
						{/if}
					</span>
				</button>
			{/if}
		</div>
		{#if failure}
			<p class="truncate text-s text-transmit" role="alert">{failure}</p>
		{:else if voice.strangers}
			<p class="line-clamp-2 text-s text-transmit" role="alert" data-testid="strangers">
				Someone in this room’s encryption is not in the room. Your microphone is held. Check the
				safety code aloud.
			</p>
		{:else if voice.failure}
			<p class="line-clamp-2 text-s text-transmit" role="alert" data-testid="voice-failure">
				{voice.failure}
			</p>
		{:else if hostNote}
			<p class="line-clamp-2 text-s text-amber" role="status" data-testid="host-note">{hostNote}</p>
		{:else if voice.notice || voice.micProblem || voice.denoiseProblem}
			<p class="line-clamp-2 text-s text-amber" role="status" data-testid="voice-notice">
				{voice.notice ?? voice.micProblem ?? voice.denoiseProblem}
			</p>
		{:else}
			<p class="truncate text-m font-semibold text-paper" data-testid="callout">{callout}</p>
		{/if}
	</section>

	<!-- The center stage: hero Join key before voice, Walkie-Talkie PTT key in a channel,
	     or purpose-built Speaker Stage in a Group Call / Group Meeting (P5B.2). -->
	<section
		class="flex min-h-0 flex-col items-center justify-center gap-3"
		aria-label={voice.inVoice && !walkie ? 'Speakers' : 'Talk'}
	>
		{#if room && (!voice.inVoice || walkie)}
			<div class="relative grid size-[216px] flex-none place-items-center">
				<svg
					class="pointer-events-none absolute inset-0 size-full -rotate-90"
					viewBox="0 0 100 100"
					aria-hidden="true"
				>
					<circle class="fill-none stroke-bezel/30" cx="50" cy="50" r="48" stroke-width="2" />
					<circle
						class={left !== null && left <= 10
							? 'fill-none stroke-transmit'
							: 'fill-none stroke-amber'}
						cx="50"
						cy="50"
						r="48"
						stroke-width="2"
						stroke-linecap="round"
						stroke-dasharray={RING}
						stroke-dashoffset={ringOffset}
						data-testid="floor-ring"
					/>
				</svg>
				<button
					class="ui-ptt"
					type="button"
					data-state={keyState}
					data-testid="talk-key"
					aria-describedby="talk-hint"
					aria-pressed={voice.inVoice && walkie ? transmitting : undefined}
					aria-disabled={voice.busy ||
						(voice.inVoice && (voice.mode === 'listen' || (walkie && voice.deafened)))}
					disabled={voice.busy}
					onpointerdown={keyDown}
					onpointermove={keyMove}
					onpointerup={keyUp}
					onpointercancel={keyUp}
					onclick={keyClick}
					oncontextmenu={(event) => event.preventDefault()}
				>
					{keyLabel.top}<small>{keyLabel.small}</small>
				</button>
			</div>
			<p id="talk-hint" class="sr-only">
				{voice.inVoice
					? walkie
						? 'Hold to talk, or slide up the key to latch it. Space or V held talks from a keyboard.'
						: 'Mutes and unmutes your microphone.'
					: 'Joins the room’s voice with your microphone.'}
			</p>
			{#if !voice.inVoice}
				<p class="text-center text-xs text-mist">
					<span class="sprite glyph small glyph-shield align-middle" aria-hidden="true"></span>
					End-to-end encrypted · no server can hear you
				</p>
				{#if alone}
					<div class="flex items-center gap-2 sm:hidden">
						<button
							class="ui-btn small"
							type="button"
							onclick={copyRoomLink}
							data-testid="quick-copy-mobile"
						>
							<span class="sprite glyph small glyph-link" aria-hidden="true"></span>{quickCopied
								? 'Copied'
								: 'Copy invite link'}
						</button>
					</div>
				{/if}
			{:else}
				<div class="flex h-6 items-center gap-3">
					<span class="ui-meter h-4" role="img" aria-label="Microphone level {voice.level} of 12">
						{#each meter as on, i (i)}
							<i class:on></i>
						{/each}
					</span>
					<span class="ui-lcd w-[64px] text-center text-s" data-testid="floor-timer">
						{left === null ? '--' : `${left}s`}
					</span>
				</div>
				{#if canHostBreakIn}
					<button
						class="ui-btn small transmit"
						type="button"
						onclick={() => voice.breakIn()}
						data-testid="stage-break-in"
					>
						Break in
					</button>
				{:else if !voice.latched && voice.settings.talkKey === 'hold' && voice.mode === 'talk'}
					<p class="text-xs text-haze">Slide up to latch</p>
				{/if}
			{/if}
		{:else if room}
			<div
				class="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-3 overflow-y-auto py-1"
				data-testid="speaker-stage"
			>
				<ul class={stageGrid} aria-label="Speakers here">
					{#each stageMembers as member (member.member)}
						{@const handPlace = handOf(member.member)}
						{@const isSpeaking = member.voice?.speaking ?? false}
						<li
							class={isSpeaking
								? 'ui-panel flex min-h-[88px] flex-col justify-between gap-2 border-[12px] [box-shadow:0_0_0_2px_var(--color-signal),0_0_18px_rgb(95_211_141/0.22)]'
								: handPlace !== null
									? 'ui-panel flex min-h-[88px] flex-col justify-between gap-2 border-[12px] [box-shadow:0_0_0_1px_var(--color-violet-light)]'
									: 'ui-panel flex min-h-[88px] flex-col justify-between gap-2 border-[12px]'}
							data-testid="member"
							data-member={member.member}
							data-speaking={isSpeaking}
							data-voice={member.voice?.state ?? 'none'}
						>
							<div class="flex items-center justify-between gap-2">
								<span
									class={isSpeaking
										? 'sprite glyph glyph-mic ui-speaking'
										: member.voice?.state === 'muted'
											? 'sprite glyph glyph-mic-off'
											: member.voice?.state === 'deafened'
												? 'sprite glyph glyph-deafen'
												: member.voice?.state === 'listening'
													? 'sprite glyph glyph-listen'
													: 'sprite glyph glyph-mic'}
									aria-hidden="true"
								></span>
								<QualityLamp quality={member.voice?.quality ?? null} />
							</div>
							<div class="flex flex-col gap-1">
								{#if member.you}
									<span class="truncate font-semibold text-paper">{member.callsign}</span>
								{:else}
									<button
										class="cursor-pointer truncate text-left font-semibold text-paper underline decoration-dotted underline-offset-4"
										type="button"
										aria-haspopup="dialog"
										onclick={(event) => openPerson(member.member, event.currentTarget)}
										data-testid="member-open"
									>
										{member.callsign}
									</button>
								{/if}
								<div class="flex flex-wrap gap-1">
									{#if member.you}<span class="ui-tag">You</span>{/if}
									{#if member.host}<span class="ui-tag amber">Host</span>{/if}
									{#if handPlace !== null}
										<span class="ui-tag hand" data-testid="member-hand">Hand {handPlace}</span>
									{/if}
									{#if badge(member)}<span class="ui-tag listen">{badge(member)}</span>{/if}
								</div>
							</div>
						</li>
					{/each}
				</ul>
				<div class="flex h-6 flex-none items-center gap-3">
					<span class="ui-meter h-4" role="img" aria-label="Microphone level {voice.level} of 12">
						{#each meter as on, i (i)}
							<i class:on></i>
						{/each}
					</span>
				</div>
			</div>
		{:else if failure}
			<a class="ui-btn small" href={resolve('/')}>Back to the console</a>
		{:else if waiting !== null}
			<p class="flex items-center gap-2 text-m text-mist" role="status" data-testid="waiting">
				<span class="ui-lamp standby"></span>Waiting for the host to let you in…
			</p>
		{:else}
			<p class="flex items-center gap-2 text-m text-mist" role="status">
				<span class="ui-lamp standby"></span>Tuning in…
			</p>
		{/if}
	</section>

	<!-- The controls: calm, thumb-safe 4-control dock below the stage (P5B.2). -->
	<section class="relative flex flex-col gap-2" aria-label="Voice controls">
		{#if room && !voice.inVoice}
			<div class="flex flex-wrap items-center justify-center gap-2">
				<button
					class="ui-btn small"
					type="button"
					disabled={voice.busy}
					onclick={() => joinVoice(false)}
					data-testid="listen-only"
				>
					<span class="sprite glyph small glyph-listen" aria-hidden="true"></span>Listen only
				</button>
				{#if room.mode === 'meeting'}
					<button
						class="ui-btn small"
						type="button"
						aria-pressed={handRaised}
						onclick={toggleHand}
						data-testid="hand-toggle"
					>
						<span class="sprite glyph small glyph-hand" aria-hidden="true"></span>{handRaised
							? 'Lower hand'
							: 'Raise hand'}
					</button>
				{/if}
				{#if secret === 'none'}
					<button
						class="ui-btn small"
						type="button"
						aria-expanded={passphraseOpen}
						onclick={() => (passphraseOpen = !passphraseOpen)}
						data-testid="passphrase-toggle"
					>
						<span class="sprite glyph small glyph-lock" aria-hidden="true"></span>Have a passphrase?
					</button>
				{/if}
			</div>
			{#if secret === 'none' && passphraseOpen}
				<label class="flex items-center gap-2 text-s text-mist">
					<span class="flex-none">Passphrase</span>
					<input
						class="ui-field min-h-[40px] min-w-0 flex-1"
						type="password"
						autocomplete="off"
						spellcheck="false"
						placeholder="Enter room passphrase"
						bind:value={passphrase}
						disabled={voice.busy}
						data-testid="passphrase"
					/>
				</label>
			{/if}
		{:else if room}
			<div class="grid grid-cols-4 gap-2">
				{#if walkie}
					<button
						class="ui-btn small flex-col"
						type="button"
						aria-pressed={voice.deafened}
						onclick={() => voice.toggleDeafen()}
						data-testid="deafen"
					>
						<span class="sprite glyph small glyph-deafen" aria-hidden="true"></span>{voice.deafened
							? 'Hear'
							: 'Deafen'}
					</button>
					<button
						class="ui-btn small flex-col"
						type="button"
						aria-pressed={voice.mode === 'listen'}
						onclick={() => (voice.mode === 'listen' ? voice.speak() : voice.listenOnly())}
						data-testid="listen-toggle"
					>
						<span class="sprite glyph small glyph-listen" aria-hidden="true"></span>{voice.mode ===
						'listen'
							? 'Talk'
							: 'Listen'}
					</button>
					<button
						class="ui-btn small flex-col"
						type="button"
						aria-expanded={settingsOpen}
						aria-controls="room-settings"
						onclick={(event) => toggleSheet('settings', event.currentTarget)}
						data-testid="settings-toggle"
					>
						<span class="sprite glyph small glyph-settings" aria-hidden="true"></span>Audio
					</button>
					<button
						class="ui-btn small flex-col"
						type="button"
						aria-pressed={voice.settings.talkKey === 'toggle'}
						onclick={() =>
							voice.setTalkKeyMode(voice.settings.talkKey === 'toggle' ? 'hold' : 'toggle')}
						data-testid="talk-mode"
					>
						<span class="sprite glyph small glyph-radio" aria-hidden="true"></span>{voice.settings
							.talkKey === 'toggle'
							? 'Tap'
							: 'Hold'}
					</button>
				{:else}
					<button
						class={voice.selfMuted ? 'ui-btn small transmit flex-col' : 'ui-btn small flex-col'}
						type="button"
						aria-pressed={voice.selfMuted}
						disabled={voice.mode === 'listen'}
						onclick={() => voice.toggleSelfMute()}
						data-testid="mute-toggle"
					>
						<span
							class={voice.selfMuted
								? 'sprite glyph small glyph-mic-off'
								: 'sprite glyph small glyph-mic'}
							aria-hidden="true"
						></span>{voice.selfMuted ? 'Unmute' : 'Mute'}
					</button>
					<button
						class="ui-btn small flex-col"
						type="button"
						aria-pressed={voice.deafened}
						onclick={() => voice.toggleDeafen()}
						data-testid="deafen"
					>
						<span class="sprite glyph small glyph-deafen" aria-hidden="true"></span>{voice.deafened
							? 'Hear'
							: 'Deafen'}
					</button>
					{#if room.mode === 'meeting'}
						<button
							class="ui-btn small flex-col"
							type="button"
							aria-pressed={handRaised}
							onclick={toggleHand}
							data-testid="hand-toggle"
						>
							<span class="sprite glyph small glyph-hand" aria-hidden="true"></span>{handRaised
								? 'Lower'
								: 'Hand'}
						</button>
					{:else}
						<button
							class="ui-btn small flex-col"
							type="button"
							aria-pressed={voice.mode === 'listen'}
							onclick={() => (voice.mode === 'listen' ? voice.speak() : voice.listenOnly())}
							data-testid="listen-toggle"
						>
							<span class="sprite glyph small glyph-listen" aria-hidden="true"
							></span>{voice.mode === 'listen' ? 'Talk' : 'Listen'}
						</button>
					{/if}
					<button
						class="ui-btn small flex-col"
						type="button"
						aria-expanded={settingsOpen}
						aria-controls="room-settings"
						onclick={(event) => toggleSheet('settings', event.currentTarget)}
						data-testid="settings-toggle"
					>
						<span class="sprite glyph small glyph-settings" aria-hidden="true"></span>Audio
					</button>
				{/if}
			</div>
			<div class="flex items-center justify-between gap-2 text-xs text-mist">
				{#if walkie}
					<span class="hidden sm:inline">
						Hold <kbd class="ui-kbd">Space</kbd> or <kbd class="ui-kbd">V</kbd> to talk
					</span>
				{:else}
					<span class="hidden sm:inline">
						<kbd class="ui-kbd">M</kbd> mute · <kbd class="ui-kbd">D</kbd> deafen ·
						<kbd class="ui-kbd">H</kbd> hand
					</span>
				{/if}
				{#if voice.needsGesture}
					<button class="ui-btn small amber" type="button" onclick={() => voice.resumeSound()}>
						Turn on sound
					</button>
				{/if}
				<button
					class="ml-auto cursor-pointer text-xs text-mist underline decoration-dotted underline-offset-4 hover:text-paper"
					type="button"
					onclick={() => voice.leave()}
					data-testid="leave-voice"
				>
					Disconnect voice
				</button>
			</div>
		{/if}
	</section>

	<!-- Who is here: compact strip in Walkie-Talkie / pre-join; slim summary bar when the
	     Speaker Stage is active in a Group Call or Meeting. -->
	<section
		class={voice.inVoice && !walkie ? 'flex flex-col gap-1' : 'flex h-[76px] flex-col gap-1'}
		aria-label="Members"
	>
		{#if room}
			<h2 class="flex items-center gap-2 text-xs tracking-[0.15em] text-mist uppercase">
				<span>{hereCount(members.length, room.capacity)}</span>
				<span class="ui-tag">{roomKind(room)}</span>
				<span class="ui-tag">{room.persistent ? 'Persistent' : 'Ephemeral'}</span>
				{#if room.status === 'ringing'}<span class="ui-tag rx">Ringing</span>{/if}
				<button
					class="ml-auto tracking-normal normal-case underline decoration-dotted underline-offset-4"
					type="button"
					aria-expanded={peopleOpen}
					aria-controls="people"
					onclick={(event) => toggleSheet('people', event.currentTarget)}
					data-testid="people-toggle"
				>
					Everyone
				</button>
			</h2>
			{#if !voice.inVoice || walkie}
				<!-- A strip that scrolls sideways: reachable from the keyboard to scroll it. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<ul class="flex min-h-0 gap-2 overflow-x-auto pb-1" tabindex="0" aria-label="Members here">
					{#each strip as member (member.member)}
						<li
							class="ui-raised flex flex-none items-center gap-2"
							data-testid="member"
							data-member={member.member}
							data-speaking={member.voice?.speaking ?? false}
							data-voice={member.voice?.state ?? 'none'}
						>
							{#if voice.inVoice}<QualityLamp quality={member.voice?.quality ?? null} />{/if}
							<span
								class={member.voice?.speaking || (member.holder && voice.inVoice)
									? 'sprite glyph small glyph-mic ui-speaking'
									: 'sprite glyph small glyph-mic'}
								aria-hidden="true"
							></span>
							{#if member.you}
								<span class="font-semibold">{member.callsign}</span>
								<span class="ui-tag">You</span>
							{:else}
								<button
									class="font-semibold underline decoration-dotted underline-offset-4"
									type="button"
									aria-haspopup="dialog"
									onclick={(event) => openPerson(member.member, event.currentTarget)}
									data-testid="member-open"
								>
									{member.callsign}
								</button>
							{/if}
							{#if handOf(member.member) !== null}
								<span class="ui-tag hand" data-testid="member-hand">
									Hand {handOf(member.member)}
								</span>
							{/if}
							{#if member.host}<span class="ui-tag amber">Host</span>{/if}
							{#if member.holder}<span class="ui-tag tx">TX</span>{/if}
							{#if badge(member)}<span class="ui-tag listen">{badge(member)}</span>{/if}
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</section>

	<p class="sr-only" aria-live="polite">{voice.announcement}</p>
	<div class="sr-only" role="log" aria-label="Room events" data-testid="room-events">
		{#each spoken as line (line.id)}<p>{line.text}</p>{/each}
	</div>
	{#if lost}
		<div class="ui-alert fixed inset-x-4 bottom-4 z-20 flex flex-col gap-3" role="alert">
			<p class="text-s text-paper">The connection to the server was lost.</p>
			<button class="ui-btn small self-start" type="button" onclick={enter}>Reconnect</button>
		</div>
	{/if}
</main>
