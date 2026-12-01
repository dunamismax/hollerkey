// The HollerKey room protocol, version 1: every HTTP body and WebSocket message
// between a client and the room server. This file is the source of truth
// (docs/protocol.md describes it in prose): src/lib/server/api/protocol.ts
// checks what clients send against it at compile time, and the Swift types of
// the iPhone and iPad app are generated from it (`pnpm protocol:swift`, P4.1).
//
// It holds what the server serves so far: the configuration, guest sessions,
// the socket's opening, rooms (P2.1: making one, Drop a Line, joining and
// leaving, voice tokens), a Walkie-Talkie channel's floor (P2.3) and invites
// (P2.2: link policies, spoken codes, rotation and revocation). Each later
// step adds the messages of what it builds (moderation) here, with the code
// that serves them.
//
// Keep this layout: type declarations only, in alphabetical order, each union
// on one line, and field names in snake_case as they are on the wire.

/** Protocol version 1. */

/** Any message a client sends on the socket. */
export type ClientMessage =
	| FloorBreakInMessage
	| FloorClaimMessage
	| FloorPolicyMessage
	| FloorReleaseMessage
	| HelloMessage
	| JoinMessage
	| LeaveMessage;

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

/**
 * `POST /api/rooms/{id}/invites`: a member makes another way into the room.
 * Neither limit given makes a permanent link; `max_uses` 1 a one-time one.
 */
export interface CreateInviteRequest {
	/** How long it lasts in seconds: 900, 3600 or 86400; null for as long as the room. */
	expires_in: number | null;
	/** How many people it lets in, 1 to 100; null for anyone. */
	max_uses: number | null;
	/** Give it a short spoken code too (`XXXX-XXXX`). */
	spoken: boolean;
}

/**
 * `POST /api/reports`: report what someone said in a room's voice. Voice is
 * never recorded: the report names the person and the room, nothing more.
 */
export interface CreateReportRequest {
	room: string;
	/** The person's reference, as the room shows them. */
	ref: string;
}

/** `POST /api/rooms`: make a room in one of the three modes, ephemeral unless `persistent`. */
export interface CreateRoomRequest {
	mode: RoomMode;
	/** Keep the room in the database as a Persistent Channel (D-6), which an unused channel leaves after 30 days. */
	persistent: boolean;
	/** A Walkie-Talkie channel's floor; null (or left out) for the default, Single-Speaker Floor Control for 60 seconds (Q-18). Other modes ignore it. */
	floor: FloorPolicy | null;
}

/** `POST /api/rooms` and `POST /api/rooms/quick` answer with the room made and its first invite. */
export interface CreateRoomResponse {
	room: RoomState;
	invite: InviteLink;
}

/** Stable codes clients branch on. */
export type ErrorCode =
	'bad_request' | 'unauthorized' | 'rate_limited' | 'not_found' | 'room_full' | 'not_allowed';

/** A refused message. Nothing changed. */
export interface ErrorMessage {
	type: 'error';
	code: ErrorCode;
	/** A sentence for the person, in English. */
	message: string;
}

/** The room's host takes the floor of a Walkie-Talkie channel, from whoever holds it. */
export interface FloorBreakInMessage {
	type: 'floor.break_in';
	room: string;
}

/** The answer to a claim when someone else holds the floor: this socket may not transmit. */
export interface FloorBusyMessage {
	type: 'floor.busy';
	room: string;
	/** The member number of whoever holds it. */
	holder: number;
}

/** A member pressed their key: they ask to transmit on a Walkie-Talkie channel. */
export interface FloorClaimMessage {
	type: 'floor.claim';
	room: string;
}

/** One speaker at a time (`single`, Single-Speaker Floor Control), or anyone at once (`open`, Open PTT). */
export type FloorControl = 'single' | 'open';

/** The answer to a claim or a break-in that succeeded: this socket may transmit now. */
export interface FloorGrantedMessage {
	type: 'floor.granted';
	room: string;
	/** How long the turn has left, in milliseconds; null with Open PTT, which has no turns. */
	left_ms: number | null;
}

/** How a Walkie-Talkie channel shares the air. */
export interface FloorPolicy {
	control: FloorControl;
	/** The transmission timer, the longest one turn lasts: 15, 30, 60 or 120 seconds. */
	seconds: number;
}

/** The room's host changes the channel's floor. */
export interface FloorPolicyMessage {
	type: 'floor.policy';
	room: string;
	control: FloorControl;
	seconds: number;
}

/** A member let go of their key. Ignored unless they hold the floor. */
export interface FloorReleaseMessage {
	type: 'floor.release';
	room: string;
}

/** The server took the floor back from this guest's sockets: they must stop transmitting. */
export interface FloorRevokedMessage {
	type: 'floor.revoked';
	room: string;
	reason: FloorRevokedReason;
}

/** Why the floor was taken back: the transmission timer ran out, or the host broke in. */
export type FloorRevokedReason = 'timeout' | 'break_in';

/** A Walkie-Talkie channel's floor as its members see it. */
export interface FloorState {
	control: FloorControl;
	seconds: number;
	/** The member number of whoever holds the floor, or null when nobody does (always, with Open PTT). */
	holder: number | null;
	/** How long the holder's turn has left when this was sent, in milliseconds; null when nobody holds it. */
	left_ms: number | null;
}

/** The floor changed, sent to every socket in the room: someone took it or let it go, or the policy changed. */
export interface FloorStateMessage {
	type: 'floor.state';
	room: string;
	floor: FloorState;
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
	/** The name the room's host revokes it by. It opens nothing. */
	id: string;
	/** 16 characters of base64url: 96 random bits. Only its hash is kept. */
	code: string;
	/** `/r/<code>`. A Room Secret, when there is one, follows as `#k=…` and never reaches the server. */
	path: string;
	/** How it stops working. */
	kind: InviteKind;
	/** Its short spoken code, `XXXX-XXXX`, which opens the same invite; null without one. Only its hash is kept. */
	spoken: string | null;
	/** When it stops working, in seconds since the epoch; null when only a revocation (or its ephemeral room's end) stops it. */
	expires_at: number | null;
	/** How many people it lets in: 1 for a one-time invite; null for anyone. */
	max_uses: number | null;
}

/** How an invite stops working: when revoked, at a time, after its first join (Drop a Line's), or after its n-th. */
export type InviteKind = 'permanent' | 'expiring' | 'one_time' | 'max_uses';

/**
 * Join a room, by an invite's code (a link's, or a spoken `XXXX-XXXX`) or, for a guest the room admitted before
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

/** Someone this guest muted or blocked. */
export interface Relation {
	ref: string;
	kind: RelationKind;
}

/** A mute is the muter's own: their client turns the person down to silence. A block also stops audio both ways, in every room the two share. */
export type RelationKind = 'mute' | 'block';

/** `GET /api/relations`: everyone this guest muted or blocked. */
export interface RelationsResponse {
	relations: Relation[];
}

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
	/** The member number of the room's host: its maker while they are in it, else whoever has been in it longest. Null when empty. */
	host: number | null;
	/** A Walkie-Talkie channel's floor; null in the other modes. */
	floor: FloorState | null;
	/** In the order they joined. */
	members: RoomMember[];
}

/** A Drop a Line call rings until the second person joins, and is open from then. Every other room is open. */
export type RoomStatus = 'ringing' | 'open';

/** `POST /api/rooms/{id}/invites/rotate`: the host replaces every link of the room with a new permanent one, which answers. The body may be left out. */
export interface RotateInvitesRequest {
	/** Give the new link a short spoken code too. */
	spoken: boolean;
}

/** Any message the server sends. */
export type ServerMessage =
	| WelcomeMessage
	| GuestMessage
	| ErrorMessage
	| RoomMessage
	| LeftMessage
	| FloorStateMessage
	| FloorGrantedMessage
	| FloorBusyMessage
	| FloorRevokedMessage;

/** `POST /api/session`: the guest this client is, made on its first visit. */
export interface SessionResponse {
	/** The reference other people know this guest by. Their id never leaves the session cookie. */
	ref: string;
	callsign: string;
	/** Whether this request made the guest. */
	created: boolean;
}

/** `PUT /api/relations/{ref}`: mute or block someone who shares a room with this guest. */
export interface SetRelationRequest {
	kind: RelationKind;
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
