// The safety rules (P2.5a): when voice reports suspend someone's speaking
// (Q-19), and the records in memory.
import { describe, expect, it } from 'vitest';
import {
	MemorySafety,
	speakingDue,
	suspendIfDue,
	VOICE_SUSPENSION_SECONDS,
	type VoiceReport
} from './safety.ts';

const NOW = 1_800_000_000;
const report = (reporter: string, room: string, network: string, ago = 60): VoiceReport => ({
	reporterId: reporter,
	targetId: 'target',
	roomId: room,
	network,
	at: NOW - ago
});

describe('when voice reports suspend speaking (Q-19)', () => {
	it('takes three people, in three rooms, from three networks, within a day', () => {
		expect(speakingDue([report('a', 'r1', 'n1'), report('b', 'r2', 'n2')], NOW)).toBe(false);
		expect(
			speakingDue([report('a', 'r1', 'n1'), report('b', 'r2', 'n2'), report('c', 'r3', 'n3')], NOW)
		).toBe(true);
	});

	it('is not reached by friends in one room, one person, or one network', () => {
		const oneRoom = [report('a', 'r1', 'n1'), report('b', 'r1', 'n2'), report('c', 'r1', 'n3')];
		const onePerson = [report('a', 'r1', 'n1'), report('a', 'r2', 'n2'), report('a', 'r3', 'n3')];
		const oneNetwork = [report('a', 'r1', 'n1'), report('b', 'r2', 'n1'), report('c', 'r3', 'n1')];
		for (const reports of [oneRoom, onePerson, oneNetwork])
			expect(speakingDue(reports, NOW)).toBe(false);
	});

	it('counts only the day before, and finds three apart among many', () => {
		const old = [report('a', 'r1', 'n1', 86_400), report('b', 'r2', 'n2'), report('c', 'r3', 'n3')];
		expect(speakingDue(old, NOW)).toBe(false);
		const mixed = [
			report('a', 'r1', 'n1'),
			report('b', 'r1', 'n2'),
			report('c', 'r1', 'n3'),
			report('b', 'r2', 'n2'),
			report('d', 'r3', 'n4')
		];
		expect(speakingDue(mixed, NOW)).toBe(true);
	});

	it('suspends for a day once, and never shortens a suspension', async () => {
		const store = new MemorySafety();
		for (const one of [report('a', 'r1', 'n1'), report('b', 'r2', 'n2')]) await store.report(one);
		expect(await suspendIfDue(store, 'target', NOW)).toBeNull();
		await store.report(report('c', 'r3', 'n3'));
		expect(await suspendIfDue(store, 'target', NOW)).toBe(NOW + VOICE_SUSPENSION_SECONDS);
		expect(await store.speakingSuspendedUntil('target', NOW)).toBe(NOW + VOICE_SUSPENSION_SECONDS);
		expect(await suspendIfDue(store, 'target', NOW)).toBeNull();
		expect(await store.speakingSuspendedUntil('target', NOW + VOICE_SUSPENSION_SECONDS)).toBeNull();
	});
});

describe('safety records in memory', () => {
	it('counts a reporter once per person and room', async () => {
		const store = new MemorySafety();
		expect(await store.report(report('a', 'r1', 'n1'))).toBe(true);
		expect(await store.report(report('a', 'r1', 'n9'))).toBe(false);
		expect(await store.report(report('a', 'r2', 'n1'))).toBe(true);
	});

	it('keeps mutes and blocks, finds blocks either way, and forgets a burned guest', async () => {
		const store = new MemorySafety();
		await store.setRelation('a', 'b', 'mute');
		await store.setRelation('a', 'b', 'block');
		await store.setRelation('c', 'a', 'block');
		await store.setRelation('a', 'd', 'mute');
		expect(await store.relations('a')).toEqual([
			{ targetId: 'b', kind: 'block' },
			{ targetId: 'd', kind: 'mute' }
		]);
		expect(await store.blocksInvolving('a')).toEqual(new Set(['b', 'c']));
		expect(await store.removeRelation('a', 'b')).toBe(true);
		expect(await store.removeRelation('a', 'b')).toBe(false);
		await store.report(report('a', 'r1', 'n1'));
		await store.erase('a');
		expect(await store.relations('a')).toEqual([]);
		expect(await store.blocksInvolving('c')).toEqual(new Set());
		expect(await store.reportsAgainst('target', 0)).toEqual([]);
	});
});
