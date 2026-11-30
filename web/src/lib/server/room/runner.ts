/**
 * A room as a running task (P2.1): every change to it goes through `change`,
 * one at a time in the order asked, and is told to its listeners only once it
 * has settled. A change that throws leaves the room as it was and tells
 * nobody. Add room operations through `change`, never as bare mutations of
 * the {@link Room} (AGENTS.md, section 8).
 *
 * Once closed, a runner refuses every change with {@link RoomClosed}: the room
 * is gone, and whoever asked is told it was not found.
 */
import { Room, type RoomSettings } from './room.ts';

/** Told after each change members can see. */
export type RoomListener = (runner: RoomRunner, changes: RoomChanges) => Promise<void> | void;

/** What a settled change altered. */
export interface RoomChanges {
	/** The room's state as members see it. */
	state: boolean;
	/** The people in its voice. */
	people: boolean;
	/** A Walkie-Talkie channel's floor (P2.3). */
	floor: boolean;
}

/** The room closed before a change reached it. */
export class RoomClosed extends Error {
	override name = 'RoomClosed';
}

export class RoomRunner {
	readonly room: Room;
	#listeners: RoomListener[] = [];
	#queue: Promise<unknown> = Promise.resolve();
	#closed = false;

	constructor(settings: RoomSettings) {
		this.room = new Room(settings);
	}

	get id(): string {
		return this.room.id;
	}

	get closed(): boolean {
		return this.#closed;
	}

	listen(listener: RoomListener): void {
		this.#listeners.push(listener);
	}

	/**
	 * Apply `work` to the room after every change asked before it, then tell
	 * the listeners what it altered. Resolves with what `work` returns.
	 */
	change<T>(work: (room: Room) => T | Promise<T>): Promise<T> {
		const run = this.#queue.then(async () => {
			if (this.#closed) throw new RoomClosed('the room has closed');
			const { version, peopleVersion } = this.room;
			const floorVersion = this.room.floor.version;
			const result = await work(this.room);
			const changes = {
				state: this.room.version !== version,
				people: this.room.peopleVersion !== peopleVersion,
				floor: this.room.floor.version !== floorVersion
			};
			if (changes.state || changes.people || changes.floor) {
				for (const listener of this.#listeners) await listener(this, changes);
			}
			return result;
		});
		this.#queue = run.catch(() => {});
		return run;
	}

	/**
	 * Close the room after every change asked so far, if `test` holds then;
	 * every later change is refused. Resolves with whether it closed.
	 */
	closeIf(test: (room: Room) => boolean): Promise<boolean> {
		const run = this.#queue.then(() => {
			if (this.#closed || !test(this.room)) return false;
			this.#closed = true;
			return true;
		});
		this.#queue = run.catch(() => {});
		return run;
	}

	/** Resolves once every change asked so far has been applied (for tests). */
	async idle(): Promise<void> {
		await this.#queue;
	}
}
