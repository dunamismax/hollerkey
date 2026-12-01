import { consoleHead } from '../site/pages.ts';

/**
 * What an invite's page (`/r/<code>`) says of itself before any script runs
 * (P3.1): that search engines must leave it out, and a preview that is the
 * same for every room. A messaging app that unfurls a link shows "HollerKey"
 * and nothing of the room, its people or its secret.
 */

/** Whether a path is an invite's page. */
export function isInvitePath(pathname: string): boolean {
	return /^\/r\/[^/]+\/?$/.test(pathname);
}

/** The tags put into an invite page's `<head>`. No room's details, ever. */
export const INVITE_HEAD = [
	'<meta name="robots" content="noindex, nofollow" />',
	'<meta property="og:site_name" content="HollerKey" />',
	'<meta property="og:title" content="HollerKey" />',
	'<meta property="og:description" content="You are invited to a voice room. Open the link to join." />',
	'<meta property="og:type" content="website" />',
	'<meta name="twitter:card" content="summary" />'
].join('');

/**
 * What the server writes into a page's `<head>` before `</head>` (P3.5): an
 * invite's generic preview, or the console's title, description and social
 * card, since the console renders in the browser alone and a link preview
 * never runs its script. The public pages render their own (`PageMeta.svelte`).
 */
export function serverHead(pathname: string): string {
	if (isInvitePath(pathname)) return INVITE_HEAD;
	if (pathname === '/') return consoleHead();
	return '';
}
