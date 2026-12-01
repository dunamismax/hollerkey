// A room's changes, one at a time (P2.1).
import { describe, expect, it } from 'vitest';
import type { Attached } from '../api/site.ts';
import { RoomClosed, RoomRunner, type RoomChanges } from './runner.ts';

const socket = (): Attached => ({ send: () => {}, end: () => {} });
const settings = {
	id: 'r_AAAAAAAAAAAAAAAA',
	name: 'Channel Kilo 27',
	mode: 'call' as const,
	persistent: false,
	direct: false,
	expiresAt: null,
	lobby: false,
	hostKey: null,
	floor: { control: 'single' as const, seconds: 60 }
};

describe('a room runner', () => {
	it('applies changes in the order asked, each after the last has settled', async () => {
		const runner = new RoomRunner(settings);
		const order: string[] = [];
		const slow = runner.change(async (room) => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			room.join('g_aaaaaaaaaaaaaaaa', 'Echo Heron 42', socket());
			order.push('slow');
		});
		const fast = runner.change((room) => {
			order.push(`fast saw ${room.members.size}`);
		});
		await Promise.all([slow, fast]);
		expect(order).toEqual(['slow', 'fast saw 1']);
	});

	it('tells its listeners what a settled change altered, and nothing of one that threw', async () => {
		const runner = new RoomRunner(settings);
		const told: RoomChanges[] = [];
		runner.listen((_, changes) => {
			told.push(changes);
		});
		const one = socket();
		await runner.change((room) => room.join('g_aaaaaaaaaaaaaaaa', 'Echo Heron 42', one));
		await runner.change((room) => room.rename('g_aaaaaaaaaaaaaaaa', 'Night Owl'));
		await expect(
			runner.change((room) => {
				room.rename('g_aaaaaaaaaaaaaaaa', 'Day Owl');
				throw new Error('refused');
			})
		).rejects.toThrow('refused');
		await runner.change(() => {});
		expect(told).toEqual([
			{ state: true, people: true, floor: false },
			{ state: true, people: false, floor: false }
		]);
	});

	it('closes only when the test holds, then refuses every change', async () => {
		const runner = new RoomRunner(settings);
		const one = socket();
		await runner.change((room) => room.join('g_aaaaaaaaaaaaaaaa', 'Echo Heron 42', one));
		expect(await runner.closeIf((room) => room.empty)).toBe(false);
		await runner.change((room) => room.drop('g_aaaaaaaaaaaaaaaa', one));
		expect(await runner.closeIf((room) => room.empty)).toBe(true);
		expect(runner.closed).toBe(true);
		await expect(runner.change(() => {})).rejects.toThrow(RoomClosed);
		expect(await runner.closeIf(() => true)).toBe(false);
	});
});
