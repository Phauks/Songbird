// Kept apart from talk-over.ts, which the room state's own module (queue.ts) reads through the
// sound settings: this rule needs queue.ts back, and one file importing the other both ways would
// leave the settings unset while the modules load.
import { sameSinger, singersOf, type Mic, type RoomState } from '../room/queue.ts';
import { duckMic, type DuckSettings } from './talk-over.ts';

/**
 * The mic Lower music for speech listens to now, or null while it should not: the setting is off,
 * or the mic belongs to someone singing the song playing now, so singing never turns the song down
 * (own analysis).
 */
export function talkMic(state: Pick<RoomState, 'mics' | 'nowPlaying'> & { sound: { mics: { duck: DuckSettings } } }): Mic | null {
	const duck = state.sound.mics.duck;
	if (!duck.on) return null;
	const mic = duckMic(duck, state.mics);
	if (!mic) return null;
	const singer = mic.singer;
	const singing = state.nowPlaying ? singersOf(state.nowPlaying) : [];
	return singer && singing.some((name) => sameSinger(name, singer)) ? null : mic;
}
