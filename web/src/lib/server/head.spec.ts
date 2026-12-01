// An invite page's head (P3.1): never indexed, and nothing of the room.
import { describe, expect, it } from 'vitest';
import { INVITE_HEAD, isInvitePath, serverHead } from './head.ts';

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

describe('the head the server writes (P3.5)', () => {
	it('gives the console its title, description, social card and address', () => {
		const head = serverHead('/');
		expect(head).toContain(
			'<title>Free encrypted walkie-talkie and voice rooms · HollerKey</title>'
		);
		expect(head).toContain('<meta name="description" content="A free, anonymous,');
		expect(head).toContain(
			'<meta property="og:image" content="https://hollerkey.com/icons/icon-512.png" />'
		);
		expect(head).toContain('<link rel="canonical" href="https://hollerkey.com/" />');
		expect(head).not.toMatch(/<script|<style|style=/);
	});

	it('gives an invite its generic preview, and other pages nothing', () => {
		expect(serverHead('/r/pQ7xT2mN9aBcDeF0')).toBe(INVITE_HEAD);
		for (const path of ['/settings', '/style', '/privacy', '/offline']) {
			expect(serverHead(path)).toBe('');
		}
	});
});
