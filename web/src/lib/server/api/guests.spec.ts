import { describe, expect, it } from 'vitest';
import { MemoryGuests } from './guests.ts';
import { guestStoreContract } from './guests.testing.ts';

const START = 1_800_000_000;

guestStoreContract('guests in memory', async () => {
	// The store reads one clock, so a guest is aged by moving it on: everyone
	// made before then is that much older, and anyone made after is new.
	let now = START;
	return {
		store: new MemoryGuests(() => now),
		age: async (_guestId, seconds) => {
			now = Math.max(now, START + seconds);
		}
	};
});

describe('guests in memory', () => {
	it('hold nothing once a burned guest is erased', async () => {
		const store = new MemoryGuests();
		const guest = await store.create();
		expect(store.size).toBe(1);
		await store.markDeleted(guest.guestId);
		await store.erase(guest.guestId);
		expect(store.size).toBe(0);
	});
});
