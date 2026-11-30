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
	literal,
	nullable,
	object,
	oneOf,
	optional,
	str,
	tagged,
	type Infer
} from './validate.ts';
import { ROOM_MODES } from '../db/schema.ts';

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

export const CreateRoomRequest = object({
	mode: oneOf(ROOM_MODES),
	persistent: optional(bool(), false)
});

// WebSocket, client to server

export const HelloMessage = object({ type: literal('hello'), protocol: literal(1) });

/** A room id or an invite code: neither is longer than 64 characters. */
const handle = optional(nullable(str({ maxLength: 64 })), null);

export const JoinMessage = object({ type: literal('join'), room: handle, invite: handle });

export const LeaveMessage = object({ type: literal('leave'), room: str({ maxLength: 64 }) });

/** Every message after the hello. */
export const RoomRequest = tagged({ join: JoinMessage, leave: LeaveMessage });

// Each schema produces exactly its type.

type Same<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Check<T extends true> = T;

export type Checks = [
	Check<Same<Infer<typeof RenameGuestRequest>, p.RenameGuestRequest>>,
	Check<Same<Infer<typeof CreateRoomRequest>, p.CreateRoomRequest>>,
	Check<Same<Infer<typeof HelloMessage>, p.HelloMessage>>,
	Check<Same<Infer<typeof JoinMessage>, p.JoinMessage>>,
	Check<Same<Infer<typeof LeaveMessage>, p.LeaveMessage>>,
	Check<Same<(typeof ROOM_MODES)[number], p.RoomMode>>
];
