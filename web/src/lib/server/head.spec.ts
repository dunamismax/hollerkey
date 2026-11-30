// An invite page's head (P3.1): never indexed, and nothing of the room.
import { describe, expect, it } from 'vitest';
import { INVITE_HEAD, isInvitePath } from './head.ts';

describe('an invite page’s head', () => {
	it('knows an invite’s path, and nothing else', () => {
		expect(isInvitePath('/r/pQ7xT2mN9aBcDeF0')).toBe(true);
		expect(isInvitePath('/r/pQ7xT2mN9aBcDeF0/')).toBe(true);
		for (const other of ['/', '/r', '/r/', '/r/a/b', '/style', '/rooms/x']) {
			expect(isInvitePath(other)).toBe(false);
		}
	});

	it('asks to be left out of search, and previews the same for every room', () => {
		expect(INVITE_HEAD).toContain('<meta name="robots" content="noindex, nofollow" />');
		expect(INVITE_HEAD).toContain('<meta property="og:title" content="HollerKey" />');
		expect(INVITE_HEAD).not.toMatch(/<script|<style|style=/);
	});
});
