// The facts the privacy policy, the terms and the support page state (P3.5,
// ported from RiverMind's policies.ts), kept in one place so each page says
// the same and `policies.spec.ts` can hold them to the code they describe.

/** When the privacy policy and the terms last changed. */
export const POLICIES_UPDATED = '1 December 2026';

/** How long an identity lasts after the last visit, in days (`SESSION_SECONDS`, `Q-11`). */
export const SESSION_DAYS = 180;

/** A guest not seen for this many days is erased (`FORGET_AFTER_SECONDS`). */
export const FORGET_DAYS = 181;

/** How long an unused Persistent Channel is kept, in days (`CHANNEL_DAYS`, `Q-9`). */
export const CHANNEL_DAYS = 30;

/** How soon the person who runs the site reviews an open report (`Q-8`, `Q-19`). */
export const REPORT_REVIEW_DAYS = 7;

/** Reports that suspend someone's speaking: from this many people, rooms and networks (`Q-19`). */
export const REPORTS_TO_SUSPEND = 3;

/** Within how many hours, and for how many hours the suspension lasts. */
export const REPORT_WINDOW_HOURS = 24;
export const SUSPENSION_HOURS = 24;

/** The most people in one room (`Q-5`). */
export const ROOM_CEILING = 50;

/** Where a person reaches the person who runs the site (`Q-8`): the project's public issue trackers. */
export const CONTACT: readonly { name: string; url: string }[] = [
	{ name: 'GitHub', url: 'https://github.com/dunamismax/hollerkey/issues' },
	{ name: 'Codeberg', url: 'https://codeberg.org/dunamismax/hollerkey/issues' }
];

/** The public source, under GPL-3.0-or-later. */
export const SOURCE = 'https://github.com/dunamismax/hollerkey';
