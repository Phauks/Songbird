import { songEndSeconds, type SongPrep } from '../prep/prep.ts';
import { playedLength } from '../playback/trim.ts';
import type { RoomState } from './queue.ts';

/**
 * When the song on stage ends, so the room moves on by itself (approved "Next song and player
 * controls" mockup, 2026-12-04). The room does this, not the Soundstage, so it works with no
 * Soundstage open. Before, the Soundstage sent `next` when its clock reached the end.
 */

/** Seconds played at which the song on stage ends: its plan's length, or the recording's (prep.ts songEndSeconds). */
export function songEndPlayed(state: RoomState, prep: SongPrep | undefined): number {
	if (!state.nowPlaying) return 0;
	return state.playback?.plan ? playedLength(state.playback.plan) : songEndSeconds(state.nowPlaying, prep);
}

/** Server ms when the song on stage ends, or null while nothing plays, it is paused or it waits for its files. */
export function songEndsAt(state: RoomState, prep: SongPrep | undefined): number | null {
	const playback = state.playback;
	if (!state.nowPlaying || !playback || playback.pausedAt !== null || playback.held) return null;
	return playback.startedAt + (songEndPlayed(state, prep) * 1000) / (playback.rate ?? 1);
}

/**
 * What the room does once the song on stage has ended at `now`: start the next song (the
 * countdown, then the song) when the host has "Start the next song by itself" on, or else let the
 * song go and wait for the host. Null while the song has not ended.
 */
export function afterSong(state: RoomState, prep: SongPrep | undefined, now: number): 'next' | 'stop' | null {
	const end = songEndsAt(state, prep);
	if (end === null || now < end) return null;
	return state.queueSettings.autoNext ? 'next' : 'stop';
}
