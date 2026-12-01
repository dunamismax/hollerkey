// The origins a page may open voice signalling from (`VOICE_ORIGINS`), as the
// handshake's `Origin` header writes them: a web origin's scheme, host and port
// (`https://hollerkey.com`). "null", which a sandboxed page sends, is never one.
//
// A browser always sends `Origin` with a WebSocket handshake, so a page on
// another site is refused before it is accepted. The iPhone and iPad app's
// native voice (P5.3) is no page and sends none, as it sends none to the API
// and `/ws`: a handshake without the header is admitted, and the voice token
// in its `hello` is what lets it in (docs/voice.md).

const WEB = new Set(['http:', 'https:']);

export function originOf(text: string): string {
	const url = new URL(text);
	if (url.pathname.replace(/^\/$/, '') !== '' || url.search || url.hash || url.username) {
		throw new Error(`${text} is not an origin: it has more than a scheme and a host`);
	}
	if (!WEB.has(url.protocol)) throw new Error(`${text} is not a web origin`);
	return url.origin;
}

export function originsOf(texts: string[]): Set<string> {
	return new Set(texts.map(originOf));
}

// Whether a handshake with this `Origin` header (undefined when it has none) may open.
export function admits(origins: ReadonlySet<string>, origin: string | undefined): boolean {
	return origin === undefined || origins.has(origin);
}
