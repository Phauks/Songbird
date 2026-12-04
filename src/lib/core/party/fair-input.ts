/**
 * Gathers what the song-fair score (fair-score.ts) needs for one song from the library of past
 * nights. Kept apart from fair-score.ts so the room rules do not load the library. Pure TypeScript.
 */
import { songKey, type Library } from '../songs/library.ts';
import type { Song } from '../songs/songs.ts';
import { baselineOf, type FairInput } from './fair-score.ts';

/**
 * What the song-fair score needs for one song: its melody estimate, its scores from earlier
 * nights in the library, and the room's usual score over every song there.
 */
export function fairInputFor(library: Pick<Library, 'nights'>, song: Pick<Song, 'id' | 'isrc'>, difficulty: number | null): FairInput {
	const key = songKey(song);
	const past: number[] = [];
	const all: number[] = [];
	for (const night of library.nights)
		for (const sung of night.sung) {
			if (typeof sung.score !== 'number') continue;
			all.push(sung.score);
			if (sung.key === key) past.push(sung.score);
		}
	return { difficulty, past, baseline: baselineOf(all) };
}
