// HollerKey voice signalling v1 (P1.4): what a client and the voice service
// (hollerkey-voice) say to each other over the `/voice` WebSocket. It is apart
// from room protocol v1 (protocol-v1.ts), which voice never changes, and
// carries a version from its first message: `hello` names it, and the service
// answers only the version it speaks. docs/protocol.md describes it in prose.
//
// A client sends requests, each with an `id` of its own choosing, and the
// service answers each with the same `id`, in the order they arrived. The
// service also sends notices, which have no `id`. Every message is one JSON
// text frame.
//
//   1. hello            the room and a voice token from the room server; the
//                       answer holds what a client needs to create or join the
//                       room's MLS group and to load mediasoup-client
//   2. group.create     the first person makes the group (docs/voice.md)
//      group.commit     everyone after joins by external commit, and members
//                       commit the removals the service proposes
//      group.refuse     a member could not apply a newcomer's commit made in
//                       its epoch (a Room Secret that does not match), and the
//                       service may go back to that epoch
//   3. transport.*      a send and a receive WebRTC transport, and a new start
//                       for one's ICE when its path was lost
//      produce          the client's one audio track, once it is in the group
//      consume          another person's track, paused until consumer.resume
//   4. status           whether this person has muted themself, deafened or
//                       listens only, which the service passes on to everyone else
//
// MLS messages travel as base64 of their RFC 9420 TLS encoding (group.ts), the
// framing mls-rs (the iPhone and iPad app, Phase 5) reads too. The service
// passes on every commit it accepts, and proposes removals, in `mls` notices.
// It holds no key and can read no frame (delivery.ts).
//
// Nothing here imports `#lib`, so the page, the service and Node all load this
// file as it is. The mediasoup types are mediasoup-client's: the service hands
// what it receives to mediasoup, which checks it.
import type { types as msc } from 'mediasoup-client';

export const VOICE_PROTOCOL = 1;
export const VOICE_PATH = '/voice';

// The largest frame either side sends. A GroupInfo for a room of fifty whose
// clients all reloaded at once (a hundred leaves) is about 25 kB in base64.
export const MAX_MESSAGE_BYTES = 32 * 1024;

// The most people in one room's voice at once (Q-5), one socket each.
export const MAX_PEOPLE = 50;
// The most people a room carries sending audio at once (Q-5, Q-15): a
// producer that is not paused. Everyone else listens, with a paused producer
// or none, and takes a turn when someone stops. A room of more than
// LARGE_ROOM people carries LARGE_ROOM_SPEAKERS, so that one media worker core
// is never saturated (P1.6 measured about 600 forwarded streams a core): a
// full room of fifty with sixteen talking forwards 784.
export const MAX_SPEAKERS = 16;
export const LARGE_ROOM = 25;
export const LARGE_ROOM_SPEAKERS = 8;

// How many people a room of `people` carries sending at once (Q-15). Someone
// already sending when the room grows past LARGE_ROOM keeps sending; nobody
// else starts until fewer than the cap are.
export function speakerCap(people: number): number {
	return people > LARGE_ROOM ? LARGE_ROOM_SPEAKERS : MAX_SPEAKERS;
}

// An MLS message or GroupInfo, as base64 (RFC 4648 section 4, with padding).
export type Base64 = string;

// Someone else in the room, as the service knows them: a name for their
// socket, the leaf they hold in the group once they are in it, and their
// audio once they send it. Who a leaf is, a client reads from its own copy of
// the group, never from the service (docs/voice.md, threat model).
//
// `muted`, `deafened` and `listening` are what that person last said of
// themself with `status`. `listening` is left out while false.
export type PeerInfo = {
	peer: string;
	leaf: number | null;
	producer: string | null;
	muted: boolean;
	deafened: boolean;
	listening?: boolean;
};

// What a person says of themself (`status`): their own microphone is muted,
// they hear nobody, or (`listening`) they listen only, their producer paused
// or absent. The service only passes it on; a muted or listening client also
// pauses its producer, so its silence does not depend on this.
export type PeerStatus = { muted: boolean; deafened: boolean; listening?: boolean };

// A WebRTC transport, for mediasoup-client's createSendTransport and
// createRecvTransport (which call `transport` its `id`).
export type TransportInfo = {
	transport: string;
	iceParameters: msc.IceParameters;
	iceCandidates: msc.IceCandidate[];
	dtlsParameters: msc.DtlsParameters;
};

export type Requests = {
	hello: {
		request: { v: number; room: string; token: string };
		response: {
			v: typeof VOICE_PROTOCOL;
			// This socket's name in the room.
			peer: string;
			// Who the token says this client is: a leaf's identity must say the same (group.ts).
			member: number;
			publicRef: string;
			// What Member.create and Member.join need.
			service: Base64;
			group: Base64;
			// The GroupInfo to join from, or null to create the group.
			groupInfo: Base64 | null;
			// The Router's capabilities, without the audio-level extension.
			routerRtpCapabilities: msc.RtpCapabilities;
			peers: PeerInfo[];
			// Until when this person may not speak, in milliseconds since the
			// epoch, because a moderator or the room's safety rules silenced them;
			// null when they may. The service refuses their `produce` until then.
			silenced: number | null;
		};
	};
	'group.create': {
		request: { groupInfo: Base64 };
		response: { epoch: number; leaf: number };
	};
	'group.commit': {
		request: { commit: Base64; groupInfo: Base64 };
		// `leaf` is the newcomer's own leaf after an external commit, else null.
		response: { epoch: number; leaf: number | null };
	};
	// This member refused the newcomer's commit that started `epoch`, made in
	// the epoch it holds: its Room Secret, or lack of one, is not the room's
	// (psk.ts). When more than half of the members it was made over refuse it,
	// the service goes back to the epoch before, and the newcomer's socket
	// closes with CLOSE.mismatch. Answered whatever the service makes of it.
	'group.refuse': {
		request: { epoch: number };
		response: Record<string, never>;
	};
	'transport.create': {
		request: { direction: 'send' | 'recv' };
		response: TransportInfo;
	};
	'transport.connect': {
		request: { transport: string; dtlsParameters: msc.DtlsParameters };
		response: Record<string, never>;
	};
	// A transport lost its path (the person's network changed): ICE starts
	// again under new credentials, and the transport, its streams and the
	// group all stand.
	'transport.restart': {
		request: { transport: string };
		response: { iceParameters: msc.IceParameters };
	};
	// `paused` makes the producer paused from the start, as a walkie-talkie's
	// is until its key is pressed; it counts among the room's speakers only
	// once resumed.
	produce: {
		request: { transport: string; rtpParameters: msc.RtpParameters; paused?: boolean };
		response: { producer: string };
	};
	'producer.pause': { request: Record<string, never>; response: Record<string, never> };
	'producer.resume': { request: Record<string, never>; response: Record<string, never> };
	consume: {
		request: { transport: string; producer: string; rtpCapabilities: msc.RtpCapabilities };
		response: { consumer: string; producer: string; rtpParameters: msc.RtpParameters };
	};
	'consumer.pause': { request: { consumer: string }; response: Record<string, never> };
	'consumer.resume': { request: { consumer: string }; response: Record<string, never> };
	status: { request: PeerStatus; response: Record<string, never> };
};

export type RequestType = keyof Requests;
export const REQUEST_TYPES: readonly RequestType[] = [
	'hello',
	'group.create',
	'group.commit',
	'group.refuse',
	'transport.create',
	'transport.connect',
	'transport.restart',
	'produce',
	'producer.pause',
	'producer.resume',
	'consume',
	'consumer.pause',
	'consumer.resume',
	'status'
];

export type ClientMessage = {
	[T in RequestType]: { id: number; type: T } & Requests[T]['request'];
}[RequestType];

// Why a request was refused. The MLS ones are delivery.ts's refusals.
export type VoiceError =
	// Not a message of this protocol, or not one that may come now.
	| 'bad-request'
	| 'unsupported-version'
	// The token is not genuine, is for another room, has expired or was used.
	| 'bad-token'
	// The room does not have this person as that member now.
	| 'not-member'
	// Something the request names that this socket does not have.
	| 'unknown'
	// More of something than a person or a room may have: people, transports,
	// producers, consumers, or speakers at once (speakerCap).
	| 'too-many'
	// Sending audio before joining the group, with the audio-level extension or
	// while silenced, or hearing someone either of you blocked.
	| 'not-allowed'
	// The service is carrying as many rooms or people as it is set to.
	| 'full'
	// The room is gone, or the media server could not do what was asked.
	| 'failed'
	| 'malformed'
	| 'no-group'
	| 'group-exists'
	| 'epoch-taken'
	| 'bad-group-info';

export type Answer<T extends RequestType = RequestType> =
	| ({ id: number; ok: true } & Requests[T]['response'])
	// A refused group.create or group.commit carries the GroupInfo to start
	// again from: null to create the group, else join it (again).
	| { id: number; ok: false; error: VoiceError; groupInfo?: Base64 | null };

export type Notice =
	// A commit the service accepted, or a removal it proposes: apply it (Member.receive).
	| { notice: 'mls'; message: Base64 }
	// Someone in the room sends audio now.
	| { notice: 'producer'; peer: PeerInfo }
	// A consumer of this client's ended, because its producer did.
	| { notice: 'consumer.closed'; consumer: string }
	// Someone's socket closed. Their leaf, if they had one, is proposed for removal.
	| { notice: 'left'; peer: string }
	// Someone said they muted themself, deafened or listen only, or no longer (`status`).
	| { notice: 'peer'; peer: PeerInfo }
	// The media server's listener started again (its public address changed):
	// every transport is gone. The group stands; make the transports again.
	| { notice: 'media.reset' }
	// This person may not speak until then, in milliseconds since the epoch,
	// and their producer is closed; or, with null, they may speak again.
	| { notice: 'silenced'; until: number | null };

export type ServerMessage = Answer | Notice;

// Close codes, in the range RFC 6455 leaves to applications.
export const CLOSE = {
	// The service is stopping (a restart or deploy), or the media worker
	// carrying this room died: come back, into a new room.
	restarting: 1012,
	// Not this protocol, or a frame over the limit.
	protocol: 4400,
	// The hello's token was refused.
	unauthorised: 4401,
	// The room no longer has this person: they left, were kicked, or the room
	// closed (the room server's member list, members.ts).
	removedFromRoom: 4403,
	// The same member joined again from another socket.
	replaced: 4409,
	// The group removed this client's leaf.
	removed: 4410,
	// The room's members refused this client's join: its Room Secret, or its
	// lack of one, does not match theirs. It comes back only with another.
	mismatch: 4412,
	// Too many messages, or hellos from one guest.
	rate: 4429,
	// The service is full: the hello was refused for that alone.
	full: 4503,
	// Never sent: what a client's own room ends with when its audio could not
	// reach the media server at all, though signalling did (room.ts, P1.5).
	unreachable: 4504
} as const;

// Base64 both ways, in the browser and in Node.
export function toBase64(bytes: Uint8Array): Base64 {
	let text = '';
	for (let at = 0; at < bytes.length; at += 0x8000) {
		text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	}
	return btoa(text);
}

// Null for anything that is not canonical base64 with padding.
export function fromBase64(text: unknown, maxBytes = MAX_MESSAGE_BYTES): Uint8Array | null {
	if (typeof text !== 'string' || text.length === 0 || text.length > (maxBytes / 3) * 4 + 4) {
		return null;
	}
	if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) return null;
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
	return toBase64(bytes) === text ? bytes : null;
}
