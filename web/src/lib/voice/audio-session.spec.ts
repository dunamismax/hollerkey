import { describe, expect, it } from 'vitest';
import { SESSION_TYPE, useAudioFor, type AudioSessionType } from './audio-session.ts';

describe('useAudioFor', () => {
	it('sets play-and-record with the microphone, playback listening only, auto out of voice', () => {
		const nav = { audioSession: { type: 'auto' as AudioSessionType } };
		expect(useAudioFor('talk', nav)).toBe('play-and-record');
		expect(nav.audioSession.type).toBe('play-and-record');
		expect(useAudioFor('listen', nav)).toBe('playback');
		expect(nav.audioSession.type).toBe('playback');
		expect(useAudioFor('out', nav)).toBe('auto');
		expect(nav.audioSession.type).toBe('auto');
		expect(SESSION_TYPE).toEqual({ talk: 'play-and-record', listen: 'playback', out: 'auto' });
	});

	it('leaves a browser without the API alone', () => {
		expect(useAudioFor('talk', {})).toBeNull();
		expect(useAudioFor('listen', undefined)).toBeNull();
	});

	it('reports a browser that refuses the type', () => {
		const refusing = {
			audioSession: {
				get type(): AudioSessionType {
					return 'auto';
				},
				set type(_value: AudioSessionType) {
					throw new TypeError('not allowed');
				}
			}
		};
		expect(useAudioFor('listen', refusing)).toBeNull();
		const ignoring = {
			audioSession: {
				get type(): AudioSessionType {
					return 'auto';
				},
				set type(_value: AudioSessionType) {
					// A browser that keeps its own.
				}
			}
		};
		expect(useAudioFor('talk', ignoring)).toBeNull();
	});

	it('does not write a type that is already set', () => {
		let writes = 0;
		let type: AudioSessionType = 'playback';
		const nav = {
			audioSession: {
				get type() {
					return type;
				},
				set type(value: AudioSessionType) {
					writes += 1;
					type = value;
				}
			}
		};
		expect(useAudioFor('listen', nav)).toBe('playback');
		expect(writes).toBe(0);
	});
});
