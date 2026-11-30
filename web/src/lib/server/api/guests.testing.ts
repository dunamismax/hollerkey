/**
 * What every {@link GuestStore} does, run against the one in memory
 * (`guests.spec.ts`) and the one in PostgreSQL (`guests.db.spec.ts`).
 */
import { describe, expect, it } from 'vitest';
import { isGuestId } from './auth.ts';
import { cleanCallsign } from './callsigns.ts';
import type { GuestStore } from './guests.ts';

export interface Harness {
	store: GuestStore;
	/** Make a guest made just now one last seen `seconds` ago. */
	age(guestId: string, seconds: number): Promise<void>;
}

export function guestStoreContract(name: string, make: () => Promise<Harness>): void {
	describe(name, () => {
		it('makes guests with ids and callsigns of their own', async () => {
			const { store } = await make();
			const [one, two] = [await store.create(), await store.create()];
			expect(isGuestId(one.guestId)).toBe(true);
			expect(one.guestId).not.toBe(two.guestId);
			expect(cleanCallsign(one.callsign)).toBe(one.callsign);
			expect(await store.get(one.guestId)).toEqual(one);
			expect(await store.get('g_nobodynobodynobo')).toBeNull();
		});

		it('lets two guests go by the same callsign', async () => {
			const { store } = await make();
			const [one, two] = [await store.create(), await store.create()];
			expect(await store.rename(one.guestId, 'Night Owl')).toEqual({
				guestId: one.guestId,
				callsign: 'Night Owl'
			});
			expect(await store.rename(two.guestId, 'Night Owl')).toEqual({
				guestId: two.guestId,
				callsign: 'Night Owl'
			});
			expect((await store.get(one.guestId))?.callsign).toBe('Night Owl');
			expect(await store.rename('g_nobodynobodynobo', 'Night Owl')).toBeNull();
		});

		it('burns a guest in two steps: unseen at once, then gone', async () => {
			const { store } = await make();
			const [burned, kept] = [await store.create(), await store.create()];
			// Erasing does nothing to a guest who has not been marked.
			await store.erase(burned.guestId);
			expect(await store.get(burned.guestId)).toEqual(burned);

			await store.markDeleted(burned.guestId);
			expect(await store.get(burned.guestId)).toBeNull();
			expect(await store.rename(burned.guestId, 'Night Owl')).toBeNull();
			expect(await store.pendingDeletions()).toEqual([burned.guestId]);

			await store.erase(burned.guestId);
			expect(await store.pendingDeletions()).toEqual([]);
			expect(await store.get(burned.guestId)).toBeNull();
			// Marking and erasing again, or a guest who never was, changes nothing.
			await store.markDeleted(burned.guestId);
			await store.erase(burned.guestId);
			await store.markDeleted('g_nobodynobodynobo');
			expect(await store.pendingDeletions()).toEqual([]);
			expect(await store.get(kept.guestId)).toEqual(kept);
		});

		it('forgets guests last seen too long ago, and keeps those seen since', async () => {
			const { store, age } = await make();
			const [old, back] = [await store.create(), await store.create()];
			await age(old.guestId, 1000);
			await age(back.guestId, 1000);
			const fresh = await store.create();
			await store.seen(back.guestId);
			expect(await store.forget(500)).toBe(1);
			expect(await store.get(old.guestId)).toBeNull();
			expect(await store.get(back.guestId)).toEqual(back);
			expect(await store.get(fresh.guestId)).toEqual(fresh);
			expect(await store.forget(500)).toBe(0);
		});
	});
}
