/**
 * Runtime checks for everything a client sends in protocol v1 (P0.3): the HTTP
 * request bodies and the socket messages.
 *
 * `protocol-v1.ts` is the protocol's source. Each schema here is checked
 * against its type there at compile time (`pnpm check`), so the two cannot
 * drift apart: a field added on one side and not the other fails the type
 * check.
 */
import type * as p from '../../protocol-v1.ts';
import { CALLSIGN_MAX } from './callsigns.ts';
import {
	bool,
	int,
	literal,
	nullable,
	object,
	oneOf,
	optional,
	str,
	tagged,
	type Infer
} from './validate.ts';
import { INVITE_KINDS, RELATION_KINDS, ROOM_MODES } from '../db/schema.ts';
import { FLOOR_CONTROLS } from '../room/floor.ts';

export const PROTOCOL_VERSION = 1;

/**
 * The oldest build of the iPhone and iPad app (`CFBundleVersion`) this server
 * serves, sent in `GET /api/config`. Raise it only when a change has to break
 * older builds, and drop their recorded sessions in `app-sessions/` with it.
 */
export const OLDEST_APP_BUILD = 1;

// HTTP

/** A typed callsign may be longer than one kept: it is trimmed and normalized before its length counts. */
export const RenameGuestRequest = object({
	callsign: nullable(str({ maxLength: CALLSIGN_MAX * 4 }))
});

/** A floor's timer is checked against the timers a channel may choose by the room server. */
export const FloorPolicy = object({
	control: oneOf(FLOOR_CONTROLS),
	seconds: int({ ge: 1, le: 3600 })
});

export const CreateRoomRequest = object({
	mode: oneOf(ROOM_MODES),
	persistent: optional(bool(), false),
	floor: optional(nullable(FloorPolicy), null)
});

/** An invite's lifetime and its count are checked against what may be chosen by the room server. */
export const CreateInviteRequest = object({
	expires_in: optional(nullable(int({ ge: 1, le: 86_400 })), null),
	max_uses: optional(nullable(int({ ge: 1, le: 100 })), null),
	spoken: optional(bool(), false)
});

export const RotateInvitesRequest = object({ spoken: optional(bool(), false) });

/** A room's id and a person's reference are short: their shape is checked where they are looked up. */
export const CreateReportRequest = object({
	room: str({ maxLength: 64 }),
	ref: str({ maxLength: 64 })
});

export const SetRelationRequest = object({ kind: oneOf(RELATION_KINDS) });

// WebSocket, client to server

export const HelloMessage = object({ type: literal('hello'), protocol: literal(1) });

/** A room id or an invite code: neither is longer than 64 characters. */
const handle = optional(nullable(str({ maxLength: 64 })), null);

export const JoinMessage = object({ type: literal('join'), room: handle, invite: handle });

const roomId = str({ maxLength: 64 });

export const LeaveMessage = object({ type: literal('leave'), room: roomId });

export const FloorClaimMessage = object({ type: literal('floor.claim'), room: roomId });

export const FloorReleaseMessage = object({ type: literal('floor.release'), room: roomId });

export const FloorBreakInMessage = object({ type: literal('floor.break_in'), room: roomId });

export const FloorPolicyMessage = object({
	type: literal('floor.policy'),
	room: roomId,
	control: oneOf(FLOOR_CONTROLS),
	seconds: int({ ge: 1, le: 3600 })
});

/** Every message after the hello. */
export const RoomRequest = tagged({
	join: JoinMessage,
	leave: LeaveMessage,
	'floor.claim': FloorClaimMessage,
	'floor.release': FloorReleaseMessage,
	'floor.break_in': FloorBreakInMessage,
	'floor.policy': FloorPolicyMessage
});

// Each schema produces exactly its type.

type Same<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Check<T extends true> = T;

export type Checks = [
	Check<Same<Infer<typeof RenameGuestRequest>, p.RenameGuestRequest>>,
	Check<Same<Infer<typeof CreateRoomRequest>, p.CreateRoomRequest>>,
	Check<Same<Infer<typeof CreateInviteRequest>, p.CreateInviteRequest>>,
	Check<Same<(typeof INVITE_KINDS)[number], p.InviteKind>>,
	Check<Same<Infer<typeof RotateInvitesRequest>, p.RotateInvitesRequest>>,
	Check<Same<Infer<typeof CreateReportRequest>, p.CreateReportRequest>>,
	Check<Same<Infer<typeof SetRelationRequest>, p.SetRelationRequest>>,
	Check<Same<(typeof RELATION_KINDS)[number], p.RelationKind>>,
	Check<Same<Infer<typeof HelloMessage>, p.HelloMessage>>,
	Check<Same<Infer<typeof JoinMessage>, p.JoinMessage>>,
	Check<Same<Infer<typeof LeaveMessage>, p.LeaveMessage>>,
	Check<Same<Infer<typeof FloorPolicy>, p.FloorPolicy>>,
	Check<Same<Infer<typeof FloorClaimMessage>, p.FloorClaimMessage>>,
	Check<Same<Infer<typeof FloorReleaseMessage>, p.FloorReleaseMessage>>,
	Check<Same<Infer<typeof FloorBreakInMessage>, p.FloorBreakInMessage>>,
	Check<Same<Infer<typeof FloorPolicyMessage>, p.FloorPolicyMessage>>,
	Check<Same<(typeof FLOOR_CONTROLS)[number], p.FloorControl>>,
	Check<Same<(typeof ROOM_MODES)[number], p.RoomMode>>
];
