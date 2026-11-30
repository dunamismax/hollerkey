// The HollerKey room protocol, version 1: every HTTP body and WebSocket message
// between a client and the room server. This file is the source of truth
// (docs/protocol.md describes it in prose): src/lib/server/api/protocol.ts
// checks what clients send against it at compile time, and the Swift types of
// the iPhone and iPad app are generated from it (`pnpm protocol:swift`, P4.1).
//
// It holds what the server serves so far: the configuration, guest sessions,
// the socket's opening, rooms (P2.1: making one, Drop a Line, joining and
// leaving, voice tokens). Each later step of Phase 2 adds the messages of what
// it builds (invites, floor control, moderation) here, with the code that
// serves them.
//
// Keep this layout: type declarations only, in alphabetical order, each union
// on one line, and field names in snake_case as they are on the wire.

/** Protocol version 1. */

/** Any message a client sends on the socket. */
export type ClientMessage = HelloMessage | JoinMessage | LeaveMessage;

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

/** `POST /api/rooms`: make a room in one of the three modes, ephemeral unless `persistent`. */
export interface CreateRoomRequest {
	mode: RoomMode;
	/** Keep the room in the database as a Persistent Channel (D-6), which an unused channel leaves after 30 days. */
	persistent: boolean;
}

/** `POST /api/rooms` and `POST /api/rooms/quick` answer with the room made and its first invite. */
export interface CreateRoomResponse {
	room: RoomState;
	invite: InviteLink;
}

/** Stable codes clients branch on. */
export type ErrorCode = 'bad_request' | 'unauthorized' | 'rate_limited' | 'not_found' | 'room_full';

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

/** A way into a room: its code, and the path of its link on the server's own origin. */
export interface InviteLink {
	/** 16 characters of base64url: 96 random bits. Only its hash is kept. */
	code: string;
	/** `/r/<code>`. A Room Secret, when there is one, follows as `#k=…` and never reaches the server. */
	path: string;
	/** Whether the link works until it is revoked, or once only (Drop a Line). */
	kind: InviteKind;
}

/** How an invite stops working. */
export type InviteKind = 'permanent' | 'one_time';

/**
 * Join a room, by an invite's code or, for a guest the room admitted before
 * (its maker, or someone who joined through an invite while it ran), by its
 * id. Exactly one of the two is given.
 */
export interface JoinMessage {
	type: 'join';
	room: string | null;
	invite: string | null;
}

/** Leave a room. Its other members stay. */
export interface LeaveMessage {
	type: 'leave';
	room: string;
}

/** This socket is no longer in the room. */
export interface LeftMessage {
	type: 'left';
	room: string;
	reason: LeftReason;
}

/** Why a socket is no longer in a room: the guest left it, or it closed. */
export type LeftReason = 'left' | 'closed';

/** `PATCH /api/guest`: take a new callsign, or with `null` a new random one. */
export interface RenameGuestRequest {
	callsign: string | null;
}

/** One person in a room. */
export interface RoomMember {
	/** Their number in the room's voice, kept while they stay. */
	member: number;
	ref: string;
	callsign: string;
}

/** The room as it now is, sent to every socket in it after each change. */
export interface RoomMessage {
	type: 'room';
	room: RoomState;
}

/** The three voice modes (D-4). */
export type RoomMode = 'walkie_talkie' | 'call' | 'meeting';

/** A room as its members see it. */
export interface RoomState {
	id: string;
	/** A name the server gives, such as `Channel Kilo 27`. People name rooms on their own devices. */
	name: string;
	mode: RoomMode;
	/** A Persistent Channel; otherwise ephemeral, gone once it empties (D-6). */
	persistent: boolean;
	/** A Drop a Line call between two people. */
	direct: boolean;
	status: RoomStatus;
	/** The most people it holds. */
	capacity: number;
	/** When an unused Persistent Channel is removed, in seconds since the epoch; each join moves it on. Null for an ephemeral room. */
	expires_at: number | null;
	/** In the order they joined. */
	members: RoomMember[];
}

/** A Drop a Line call rings until the second person joins, and is open from then. Every other room is open. */
export type RoomStatus = 'ringing' | 'open';

/** Any message the server sends. */
export type ServerMessage =
	WelcomeMessage | GuestMessage | ErrorMessage | RoomMessage | LeftMessage;

/** `POST /api/session`: the guest this client is, made on its first visit. */
export interface SessionResponse {
	/** The reference other people know this guest by. Their id never leaves the session cookie. */
	ref: string;
	callsign: string;
	/** Whether this request made the guest. */
	created: boolean;
}

/** `POST /api/rooms/{id}/voice`: a member's way into the room's voice, admitted once within a minute. */
export interface VoiceGrantResponse {
	room: string;
	/** Their number in the room's voice. */
	member: number;
	token: string;
	/** The voice service's path on the server's own origin: `/voice`. */
	url: string;
}

/** The answer to a `hello`: the socket is open as this guest. */
export interface WelcomeMessage {
	type: 'welcome';
	protocol: 1;
	ref: string;
	callsign: string;
}
