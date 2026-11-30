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
import { literal, nullable, object, str, type Infer } from './validate.ts';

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

// WebSocket, client to server

export const HelloMessage = object({ type: literal('hello'), protocol: literal(1) });

// Each schema produces exactly its type.

type Same<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Check<T extends true> = T;

export type Checks = [
	Check<Same<Infer<typeof RenameGuestRequest>, p.RenameGuestRequest>>,
	Check<Same<Infer<typeof HelloMessage>, p.HelloMessage>>
];
