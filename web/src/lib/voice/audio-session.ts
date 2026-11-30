// What the page tells the browser its audio is for (P3.2), where the browser
// has the Audio Session API (`navigator.audioSession`, Safari on iPhone and
// iPad): https://w3c.github.io/audio-session/.
//
// Why: under the spec's `auto`, a page whose sound is only Web Audio resolves
// to `ambient` (an AudioContext's default type, §5.4 and §6.1), and on an
// iPhone the ambient audio-session category is the one the ring/silent switch
// silences. A listen-only member hears the room through `Playback`'s Web Audio
// mix, so with the switch on they would hear nothing. So the room page says:
//
//   - `play-and-record` while it sends a microphone (what `auto` resolves to
//     anyway once a microphone track is live; said outright so that letting go
//     of the talk key never drops the phone back to ambient);
//   - `playback` while in voice listening only, so the room plays with the
//     switch on, as a call does;
//   - `auto` once out of voice, so the page goes back to the browser's choice.
//
// Browsers without the API are left alone. Whether a real iPhone does as the
// spec says is for the owner's device check (P6.3).

export type AudioUse = 'talk' | 'listen' | 'out';

export type AudioSessionType =
	'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';

type WithSession = { audioSession?: { type: AudioSessionType } };

export const SESSION_TYPE: Readonly<Record<AudioUse, AudioSessionType>> = {
	talk: 'play-and-record',
	listen: 'playback',
	out: 'auto'
};

/**
 * Tell the browser what the page's audio is for; returns the type set, or null
 * where the browser has no Audio Session API or refused it.
 */
export function useAudioFor(
	use: AudioUse,
	nav: WithSession | undefined = typeof navigator === 'undefined'
		? undefined
		: (navigator as WithSession)
): AudioSessionType | null {
	const session = nav?.audioSession;
	if (!session || typeof session !== 'object' || !('type' in session)) return null;
	const type = SESSION_TYPE[use];
	try {
		if (session.type !== type) session.type = type;
		return session.type === type ? type : null;
	} catch {
		return null;
	}
}
