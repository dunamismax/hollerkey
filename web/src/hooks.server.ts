import type { Handle } from '@sveltejs/kit/hooks';
import { withSocketOrigin } from '#lib/server/csp.ts';
import { INVITE_HEAD, isInvitePath } from '#lib/server/head.ts';

// Pages carry the policy from vite.config.ts (with the hash of SvelteKit's
// start-up script). Older Safari releases do not count ws:// or wss:// as
// 'self', so the page's own socket origin is named as well.
//
// An invite's page (`/r/<code>`) is never indexed, and its HTML carries the
// same generic preview for every room, so a messaging app that unfurls a link
// learns nothing of the room behind it (AGENTS.md, SSR vs CSR & privacy).
export const handle: Handle = async ({ event, resolve }) => {
	const invite = isInvitePath(event.url.pathname);
	const response = await resolve(
		event,
		invite
			? { transformPageChunk: ({ html }) => html.replace('</head>', `${INVITE_HEAD}</head>`) }
			: undefined
	);
	const policy = response.headers.get('content-security-policy');
	if (policy) {
		response.headers.set('content-security-policy', withSocketOrigin(policy, event.url));
	}
	if (invite) response.headers.set('x-robots-tag', 'noindex, nofollow');
	return response;
};
