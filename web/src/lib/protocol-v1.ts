// The HollerKey room protocol, version 1: every HTTP body and WebSocket message
// between a client and the room server. This file is the source of truth
// (docs/protocol.md describes it in prose): src/lib/server/api/protocol.ts
// checks what clients send against it at compile time, and the Swift types of
// the iPhone and iPad app are generated from it (`pnpm protocol:swift`, P4.1).
//
// It holds what the server serves so far: the configuration, guest sessions
// and the socket's opening. Each step of Phase 2 adds the messages of what it
// builds (rooms, invites, floor control, moderation) here, with the code that
// serves them.
//
// Keep this layout: type declarations only, in alphabetical order, each union
// on one line, and field names in snake_case as they are on the wire.

/** Protocol version 1. */

/** `GET /api/config`: what a client needs to know before it does anything. */
export interface ConfigResponse {
	protocol: number;
	/** The fewest and the most characters a callsign has. */
	callsign_min: number;
	callsign_max: number;
	/**
	 * The oldest build of the iPhone and iPad app (its `CFBundleVersion`) this
	 * server still serves. An older build asks to be updated. Pages ignore it.
	 */
	oldest_app_build: number;
}

/** Stable codes clients branch on. */
export type ErrorCode = 'bad_request' | 'unauthorized' | 'rate_limited';

/** A refused message. Nothing changed. */
export interface ErrorMessage {
	type: 'error';
	code: ErrorCode;
	/** A sentence for the person, in English. */
	message: string;
}

/**
 * The guest's own callsign changed, sent to every socket of theirs: a rename
 * in one tab reaches the others.
 */
export interface GuestMessage {
	type: 'guest';
	ref: string;
	callsign: string;
}

/** `PATCH /api/guest` answers with the guest as they now are. */
export interface GuestResponse {
	/** The reference other people know this guest by. */
	ref: string;
	callsign: string;
}

/** The first message on every socket. */
export interface HelloMessage {
	type: 'hello';
	protocol: 1;
}

/** Every HTTP error: a status code and a sentence for the person. */
export interface HttpError {
	detail: string;
}

/** `PATCH /api/guest`: take a new callsign, or with `null` a new random one. */
export interface RenameGuestRequest {
	callsign: string | null;
}

/** Any message the server sends. */
export type ServerMessage = WelcomeMessage | GuestMessage | ErrorMessage;

/** `POST /api/session`: the guest this client is, made on its first visit. */
export interface SessionResponse {
	/** The reference other people know this guest by. Their id never leaves the session cookie. */
	ref: string;
	callsign: string;
	/** Whether this request made the guest. */
	created: boolean;
}

/** The answer to a `hello`: the socket is open as this guest. */
export interface WelcomeMessage {
	type: 'welcome';
	protocol: 1;
	ref: string;
	callsign: string;
}
