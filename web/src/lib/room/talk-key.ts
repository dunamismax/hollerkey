// A page's talk key in a Walkie-Talkie channel (P2.3): what pressing and
// letting go of it does, given the channel's floor. The room page (P3.2)
// drives it from its PTT button and the Space and V keys, feeds it every room
// message for the channel, and gives it the room socket, the voice room's
// `setSending` and the earcons. It holds no view.
//
// The microphone sends only while the key is down and the person may
// transmit: at once with Open PTT, and with Single-Speaker Floor Control only
// once the server granted them the floor. Pressing sends `floor.claim`; until
// the answer, nothing is sent (no audio leaks while the channel is busy).
// `floor.busy` sounds the busy tone and the key stays dead until it is let go
// and pressed again. Letting go sends `floor.release` and, after a
// transmission, the Roger Beep. When the server takes the floor back (the
// timer ran out, or the host broke in), sending stops at once and the busy
// tone sounds.
import type * as p from '../protocol-v1.ts';
import type { Cue } from '../voice/earcons.ts';

export type TalkState =
	// Nobody transmits here; the key is up.
	| 'standby'
	// The key is down and the claim has not been answered yet.
	| 'waiting'
	// This person is on the air.
	| 'transmitting'
	// The key is down, but the floor is someone else's (or was taken back).
	| 'busy'
	// Someone else holds the floor.
	| 'receiving';

export type TalkKeyOptions = {
	room: string;
	// This guest's public reference, to find their member number in the room.
	ref: string;
	send(message: p.FloorClaimMessage | p.FloorReleaseMessage | p.FloorBreakInMessage): void;
	// Start or stop the microphone's audio (VoiceRoom.setSending).
	sending(on: boolean): void;
	cue?(cue: Cue): void;
	// Something changed that the page shows.
	onchange?(state: TalkState): void;
};

export class TalkKey {
	readonly #options: TalkKeyOptions;
	#floor: p.FloorState | null = null;
	#me: number | null = null;
	#pressed = false;
	// The claim of this press: not answered yet, granted, or refused.
	#claim: 'none' | 'asked' | 'granted' | 'refused' = 'none';
	#transmitting = false;
	#state: TalkState = 'standby';

	constructor(options: TalkKeyOptions) {
		this.#options = options;
	}

	get state(): TalkState {
		return this.#state;
	}

	get transmitting(): boolean {
		return this.#transmitting;
	}

	get floor(): p.FloorState | null {
		return this.#floor;
	}

	// The key went down: from the button, Space or V.
	press(): void {
		if (this.#pressed) return;
		this.#pressed = true;
		this.#claim = 'asked';
		this.#options.send({ type: 'floor.claim', room: this.#options.room });
		this.#update();
	}

	// The host takes the floor from whoever holds it (Priority Break-In, D-4, P5B.2).
	breakIn(): void {
		this.#pressed = true;
		this.#claim = 'asked';
		this.#options.send({ type: 'floor.break_in', room: this.#options.room });
		this.#update();
	}

	// The key came up.
	lift(): void {
		if (!this.#pressed) return;
		this.#pressed = false;
		const was = this.#transmitting;
		// A claim still unanswered is let go too: its grant, if it comes, is released.
		if (this.#claim !== 'refused') {
			this.#options.send({ type: 'floor.release', room: this.#options.room });
		}
		this.#claim = 'none';
		this.#update();
		if (was) this.#options.cue?.('roger');
	}

	// A message from the room socket.
	heard(message: p.ServerMessage): void {
		switch (message.type) {
			case 'room': {
				if (message.room.id !== this.#options.room) return;
				this.#me =
					message.room.members.find((member) => member.ref === this.#options.ref)?.member ?? null;
				this.#setFloor(message.room.floor);
				return;
			}
			case 'floor.state':
				if (message.room === this.#options.room) this.#setFloor(message.floor);
				return;
			case 'floor.granted':
				if (message.room !== this.#options.room) return;
				if (this.#pressed && this.#claim === 'asked') {
					this.#claim = 'granted';
					// The floor's new state follows the grant: it is this person's now.
					if (this.#floor && this.#floor.control === 'single' && this.#me !== null) {
						this.#floor = { ...this.#floor, holder: this.#me, left_ms: message.left_ms };
					}
					this.#update();
				}
				return;
			case 'floor.busy':
				if (message.room !== this.#options.room) return;
				if (this.#pressed && this.#claim === 'asked') {
					this.#claim = 'refused';
					this.#update();
					this.#options.cue?.('busy');
				}
				return;
			case 'floor.revoked':
				if (message.room !== this.#options.room) return;
				if (this.#pressed) this.#claim = 'refused';
				this.#update();
				this.#options.cue?.('busy');
				return;
			case 'left':
				if (message.room === this.#options.room) this.reset();
				return;
		}
	}

	// The room is gone, or its socket: nothing is sent, and the key is up.
	reset(): void {
		this.#pressed = false;
		this.#claim = 'none';
		this.#floor = null;
		this.#update();
	}

	#setFloor(floor: p.FloorState | null): void {
		this.#floor = floor;
		// The floor went to someone else under a grant of this press: it is lost.
		if (this.#claim === 'granted' && floor?.control === 'single' && floor.holder !== this.#me) {
			this.#claim = 'refused';
		}
		this.#update();
	}

	#update(): void {
		const floor = this.#floor;
		const open = floor?.control === 'open';
		const transmitting =
			floor !== null &&
			this.#pressed &&
			this.#claim !== 'refused' &&
			(open || (this.#claim === 'granted' && floor.holder === this.#me && this.#me !== null));
		if (transmitting !== this.#transmitting) {
			this.#transmitting = transmitting;
			this.#options.sending(transmitting);
			if (transmitting) this.#options.cue?.('key');
		}
		let state: TalkState;
		if (transmitting) state = 'transmitting';
		else if (this.#pressed && this.#claim === 'refused') state = 'busy';
		else if (this.#pressed) state = 'waiting';
		else if (floor?.holder !== null && floor?.holder !== undefined && floor.holder !== this.#me) {
			state = 'receiving';
		} else state = 'standby';
		if (state !== this.#state) {
			this.#state = state;
			this.#options.onchange?.(state);
		}
	}
}
