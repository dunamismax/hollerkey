// A Walkie-Talkie channel's floor (P2.3), on its own: claims, turns, timers
// and policies, with no room server around it.
import { describe, expect, it } from 'vitest';
import type { Attached } from '../api/site.ts';
import { DEFAULT_FLOOR, Floor, floorPolicyOf, isFloorSeconds } from './floor.ts';

const socket = (): Attached => ({ send: () => {}, end: () => {} });

describe('a floor', () => {
	it('holds one speaker at a time, for at most its timer', () => {
		const floor = new Floor();
		const [a, b] = [socket(), socket()];
		expect(floor.view(0)).toEqual({ control: 'single', seconds: 60, holder: null, left_ms: null });
		const first = floor.claim('g_a', 0, a, 1000);
		expect(first).toMatchObject({
			granted: true,
			holder: { member: 0, since: 1000, until: 61_000 }
		});
		expect(floor.claim('g_b', 1, b, 2000)).toMatchObject({ granted: false, holder: { member: 0 } });
		expect(floor.view(31_000)).toMatchObject({ holder: 0, left_ms: 30_000 });
		expect(floor.view(90_000)).toMatchObject({ holder: 0, left_ms: 0 });
		// A late timer of another turn ends nothing; its own ends it.
		expect(floor.expire(first.holder!.turn + 1)).toBeNull();
		expect(floor.expire(first.holder!.turn)).toMatchObject({ guestId: 'g_a' });
		expect(floor.holder).toBeNull();
	});

	it('lets go when its holder releases, or the socket that claimed it closes', () => {
		const floor = new Floor();
		const [a, other] = [socket(), socket()];
		floor.claim('g_a', 0, a, 0);
		expect(floor.release('g_b')).toBe(false);
		expect(floor.dropSocket(other)).toBe(false);
		expect(floor.dropSocket(a)).toBe(true);
		floor.claim('g_a', 0, a, 0);
		expect(floor.release('g_a')).toBe(true);
		expect(floor.holder).toBeNull();
	});

	it('breaks in for the host, and grants every claim with Open PTT', () => {
		const floor = new Floor();
		floor.claim('g_a', 0, socket(), 0);
		const broke = floor.breakIn('g_host', 2, socket(), 5);
		expect(broke.lost?.guestId).toBe('g_a');
		expect(broke.holder?.guestId).toBe('g_host');
		const version = floor.version;
		expect(floor.setPolicy({ control: 'single', seconds: 60 })).toBe(false);
		expect(floor.version).toBe(version);
		expect(floor.setPolicy({ control: 'open', seconds: 30 })).toBe(true);
		expect(floor.holder).toBeNull();
		expect(floor.claim('g_a', 0, socket(), 0)).toEqual({ granted: true, holder: null });
		expect(floor.claim('g_b', 1, socket(), 0)).toEqual({ granted: true, holder: null });
		expect(floor.breakIn('g_host', 2, socket(), 0)).toEqual({ holder: null, lost: null });
	});

	it('reads a stored policy, or the default for anything it does not know', () => {
		expect(floorPolicyOf({ control: 'open', seconds: 15 })).toEqual({
			control: 'open',
			seconds: 15
		});
		for (const odd of [
			undefined,
			null,
			[],
			{},
			{ control: 'open', seconds: 45 },
			{ control: 'x' }
		]) {
			expect(floorPolicyOf(odd)).toEqual(DEFAULT_FLOOR);
		}
		expect([15, 30, 60, 120].every(isFloorSeconds)).toBe(true);
		expect([0, 45, 61, 600].some(isFloorSeconds)).toBe(false);
	});
});
