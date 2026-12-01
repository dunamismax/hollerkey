// The HollerKey room protocol, version 1: every HTTP body and WebSocket message
// between a client and the room server. This file is the source of truth
// (docs/protocol.md describes it in prose): src/lib/server/api/protocol.ts
// checks what clients send against it at compile time, and the Swift types of
// the iPhone and iPad app are generated from it (`pnpm protocol:swift`, P4.1).
//
// It holds what the server serves so far: the configuration, guest sessions,
// the socket's opening, rooms (P2.1: making one, Drop a Line, joining and
// leaving, voice tokens), a Walkie-Talkie channel's floor (P2.3) and invites
// (P2.2: link policies, spoken codes, rotation and revocation), safety records
// (P2.5a) and moderation (P2.4: hands, the host, lock, the waiting lobby,
// mute all, mode switches, kicks). Each later step adds the messages of what
// it builds here, with the code that serves them.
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
	| HandDismissMessage
	| HandLowerMessage
	| HandRaiseMessage
	| HelloMessage
	| HostTransferMessage
	| JoinMessage
	| LeaveMessage
	| LobbyAdmitMessage
	| LobbyDeclineMessage
	| MemberKickMessage
	| MuteAllMessage
	| RoomLobbyMessage
	| RoomLockMessage
	| RoomModeMessage
	| UnmuteAskMessage;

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
	/** Newcomers knock and wait for the host to let them in (the waiting lobby); false or left out to let them straight in. Build 1 of the app leaves it out. */
	lobby?: boolean;
}

/** `POST /api/rooms` and `POST /api/rooms/quick` answer with the room made and its first invite. */
export interface CreateRoomResponse {
	room: RoomState;
	invite: InviteLink;
}

/** Stable codes clients branch on. */
export type ErrorCode =
	| 'bad_request'
	| 'unauthorized'
	| 'rate_limited'
	| 'not_found'
	| 'room_full'
	| 'not_allowed'
	| 'room_locked';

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

/** The host lowers someone's raised hand. */
export interface HandDismissMessage {
	type: 'hand.dismiss';
	room: string;
	/** Their member number. */
	member: number;
}

/** A member lowers their own hand. */
export interface HandLowerMessage {
	type: 'hand.lower';
	room: string;
}

/** A member raises their hand: they join the end of the room's queue to speak. */
export interface HandRaiseMessage {
	type: 'hand.raise';
	room: string;
}

/** The first message on every socket. */
export interface HelloMessage {
	type: 'hello';
	protocol: 1;
}

/** The host hands the room to another member, who becomes its host. */
export interface HostTransferMessage {
	type: 'host.transfer';
	room: string;
	member: number;
}

/** Every HTTP error: a status code and a sentence for the person. */
export interface HttpError {
	detail: string;
}

/** How an invite stops working: when revoked, at a time, after its first join (Drop a Line's), or after its n-th. */
export type InviteKind = 'permanent' | 'expiring' | 'one_time' | 'max_uses';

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

/** Why a socket is no longer in a room: the guest left it, it closed, the host removed them, or the host turned their knock down. */
export type LeftReason = 'left' | 'closed' | 'kicked' | 'declined';

/** The host lets someone waiting in the lobby into the room. */
export interface LobbyAdmitMessage {
	type: 'lobby.admit';
	room: string;
	/** The waiting person's reference. */
	ref: string;
}

/** The host turns down someone waiting in the lobby: they never enter the room or its voice. */
export interface LobbyDeclineMessage {
	type: 'lobby.decline';
	room: string;
	ref: string;
}

/**
 * The host removes a member: their sockets leave the room, the voice service
 * removes them from the room's MLS group at once, and they cannot come back
 * while the room runs.
 */
export interface MemberKickMessage {
	type: 'member.kick';
	room: string;
	member: number;
}

/** The host asks everyone else to mute. */
export interface MuteAllMessage {
	type: 'mute.all';
	room: string;
}

/** The host asked this guest to mute: the client mutes its microphone. It never unmutes one by itself. */
export interface MutedMessage {
	type: 'muted';
	room: string;
}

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

/** The host turns the waiting lobby on or off. Turning it off lets everyone waiting in. */
export interface RoomLobbyMessage {
	type: 'room.lobby';
	room: string;
	lobby: boolean;
}

/** The host locks the room, or unlocks it. A locked room lets nobody new in; whoever it admitted before may come back. */
export interface RoomLockMessage {
	type: 'room.lock';
	room: string;
	locked: boolean;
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

/** The host switches the room's mode live. Nobody leaves the room or its voice. */
export interface RoomModeMessage {
	type: 'room.mode';
	room: string;
	mode: RoomMode;
}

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
	/** Locked: nobody new gets in. */
	locked: boolean;
	/** Newcomers wait in the lobby until the host lets them in. */
	lobby: boolean;
	/** The member numbers of raised hands, the first raised first. */
	hands: number[];
	/** Who waits in the lobby, the first to knock first: only the host's sockets see them, and others an empty list. */
	waiting: WaitingGuest[];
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
	| FloorRevokedMessage
	| WaitingMessage
	| MutedMessage
	| UnmuteAskedMessage;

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

/** The host asks a member to unmute. Only that person's own gesture unmutes them. */
export interface UnmuteAskMessage {
	type: 'unmute.ask';
	room: string;
	member: number;
}

/** The host asked this guest to unmute: the client shows the request and waits for their gesture. */
export interface UnmuteAskedMessage {
	type: 'unmute.asked';
	room: string;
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

/** Someone waiting in the lobby, as the host sees them: their callsign and nothing more. */
export interface WaitingGuest {
	ref: string;
	callsign: string;
}

/** This socket knocked: it waits in the room's lobby for the host, outside the room and its voice. */
export interface WaitingMessage {
	type: 'waiting';
	room: string;
	/** The room's name, for the waiting screen. */
	name: string;
}

/** The answer to a `hello`: the socket is open as this guest. */
export interface WelcomeMessage {
	type: 'welcome';
	protocol: 1;
	ref: string;
	callsign: string;
}
