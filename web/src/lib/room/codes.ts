// The codes people pass between them to get into a room (P2.2), read the same
// by the pages, the server and (through their fixtures) the app: a link's
// code, 16 characters of base64url, and a short spoken code, `XXXX-XXXX` from
// 30 characters none of which reads or sounds like another (no 0, O, 1, I, L
// or U). Pure: no `#lib` imports, so the server imports it as it is.

/** The shape of a link's code. */
export const INVITE_CODE = /^[A-Za-z0-9_-]{16}$/;

/** The characters of a spoken code. */
export const SPOKEN_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A spoken code as someone may type it: either case, the hyphen or a space optional. */
export const SPOKEN_CODE = /^[2-9A-HJKMNP-TV-Z]{4}[- ]?[2-9A-HJKMNP-TV-Z]{4}$/i;

/** A spoken code as typed, in its one form (`XXXX-XXXX`), or null if it is not one. */
export function normalSpokenCode(typed: string): string | null {
	const trimmed = typed.trim();
	if (!SPOKEN_CODE.test(trimmed)) return null;
	const bare = trimmed.toUpperCase().replace(/[- ]/, '');
	return `${bare.slice(0, 4)}-${bare.slice(4)}`;
}

/**
 * What someone typed or pasted to get into a room, as the code its link's path
 * takes: a spoken code in its one form, a link's code, or the code of a pasted
 * link (`…/r/<code>`, its `#k=` fragment kept). Null when it is none of these.
 */
export function enteredCode(typed: string): { code: string; fragment: string } | null {
	const text = typed.trim();
	const spoken = normalSpokenCode(text);
	if (spoken !== null) return { code: spoken, fragment: '' };
	if (INVITE_CODE.test(text)) return { code: text, fragment: '' };
	const link = /\/r\/([A-Za-z0-9_-]{16})\/?(#.*)?$/.exec(text);
	return link ? { code: link[1], fragment: link[2] ?? '' } : null;
}
