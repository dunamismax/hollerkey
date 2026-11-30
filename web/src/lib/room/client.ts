// The page's side of the room server's HTTP API (P3.1): the guest's session,
// their callsign, Burn Identity, and making rooms. Every request goes to the
// page's own origin with its cookie; the server answers errors as
// `{ detail }`, a sentence for the person, which `ApiError` carries.
import type * as p from '../protocol-v1.ts';

export class ApiError extends Error {
	override name = 'ApiError';
	readonly status: number;

	constructor(status: number, detail: string) {
		super(detail);
		this.status = status;
	}
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
	let response: Response;
	try {
		response = await fetch(path, {
			method,
			headers: body === undefined ? {} : { 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	} catch {
		throw new ApiError(0, 'The server cannot be reached. Check the connection and try again.');
	}
	if (response.status === 204) return undefined as T;
	let parsed: unknown = null;
	try {
		parsed = await response.json();
	} catch {
		// An answer without a body of JSON: the status says enough.
	}
	if (!response.ok) {
		const detail =
			typeof parsed === 'object' && parsed !== null && 'detail' in parsed
				? String((parsed as p.HttpError).detail)
				: `The server answered ${response.status}.`;
		throw new ApiError(response.status, detail);
	}
	return parsed as T;
}

/** The guest this browser is, made on its first visit. */
export const session = () => call<p.SessionResponse>('POST', '/api/session');

/** Take a new callsign, or with `null` a new random one. */
export const rename = (callsign: string | null) =>
	call<p.GuestResponse>('PATCH', '/api/guest', { callsign } satisfies p.RenameGuestRequest);

/** Burn Identity (D-3): the guest is erased at once, everywhere. */
export const burn = () => call<void>('DELETE', '/api/guest');

/** Make a room; its maker enters it through its invite's link. */
export const createRoom = (request: p.CreateRoomRequest) =>
	call<p.CreateRoomResponse>('POST', '/api/rooms', request);

/** Drop a Line: a 1-on-1 call with a one-time link for the other person. */
export const dropALine = () => call<p.CreateRoomResponse>('POST', '/api/rooms/quick');

/** A member's way into the room's voice: a token good once, within a minute. */
export const voiceGrant = (room: string) =>
	call<p.VoiceGrantResponse>('POST', `/api/rooms/${encodeURIComponent(room)}/voice`);

/** `GET /api/config`: the callsign's length and the protocol. */
export const config = () => call<p.ConfigResponse>('GET', '/api/config');
