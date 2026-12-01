import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SESSION_SECONDS } from '../server/api/auth.ts';
import {
	VOICE_REPORT_WINDOW_SECONDS,
	VOICE_REPORTS_TO_SUSPEND,
	VOICE_SUSPENSION_SECONDS
} from '../server/api/safety.ts';
import { FORGET_AFTER_SECONDS } from '../server/api/site.ts';
import { ROOM_CAPACITY } from '../server/room/room.ts';
import { CHANNEL_DAYS as STORE_CHANNEL_DAYS } from '../server/room/store.ts';
import {
	CHANNEL_DAYS,
	FORGET_DAYS,
	REPORT_WINDOW_HOURS,
	REPORTS_TO_SUSPEND,
	ROOM_CEILING,
	SESSION_DAYS,
	SUSPENSION_HOURS
} from './policies.ts';

// What the privacy policy, the terms and the support page state must be what
// the code does (P3.5, as RiverMind's policies.spec.ts).
describe('the facts the policies state', () => {
	it('gives the identity’s life and its erasure as the server keeps them', () => {
		expect(SESSION_DAYS * 24 * 3600).toBe(SESSION_SECONDS);
		expect(FORGET_DAYS * 24 * 3600).toBe(FORGET_AFTER_SECONDS);
	});

	it('gives a Persistent Channel’s life as the room store keeps it', () => {
		expect(CHANNEL_DAYS).toBe(STORE_CHANNEL_DAYS);
	});

	it('gives the suspension rule as the safety records apply it', () => {
		expect(REPORTS_TO_SUSPEND).toBe(VOICE_REPORTS_TO_SUSPEND);
		expect(REPORT_WINDOW_HOURS * 3600).toBe(VOICE_REPORT_WINDOW_SECONDS);
		expect(SUSPENSION_HOURS * 3600).toBe(VOICE_SUSPENSION_SECONDS);
	});

	it('gives a room’s ceiling as the room server holds it', () => {
		expect(ROOM_CEILING).toBe(ROOM_CAPACITY);
	});

	it('keeps no access log, as the privacy page says, here or in the self-hosting kit', () => {
		for (const file of ['deploy/hollerkey.com.caddy', 'deploy/docker/Caddyfile.example']) {
			const site = readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');
			// No `log` directive in the site: Caddy writes no access log for it.
			expect(
				site.split('\n').filter((line) => /^\s*log(\s|$)/.test(line)),
				file
			).toEqual([]);
		}
	});
});
