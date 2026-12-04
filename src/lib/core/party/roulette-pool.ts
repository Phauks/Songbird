/**
 * The songs a Roulette spin can pick from, from the library (party/roulette.ts). Kept apart from
 * roulette.ts because the library module reaches the room rules, which use roulette.ts.
 */
import { sameSinger } from '../room/queue.ts';
import { songOf, type Library } from '../songs/library.ts';
import type { Song } from '../songs/songs.ts';
import type { PoolSong, PoolSource } from './roulette.ts';
import type { PartySettings } from './settings.ts';

/**
 * The songs a spin can pick from: favorites and songs sung on past nights (each on its own host
 * switch), without repeats, and only ready ones unless the host allows songs that are not.
 */
export function rouletteSongs(
	library: Pick<Library, 'songs' | 'favorites' | 'nights'>,
	ready: (song: Song) => boolean,
	party: Pick<PartySettings, 'spinFavorites' | 'spinSung' | 'spinNotReady'>
): PoolSong[] {
	const pool = new Map<string, PoolSong>();
	const add = (key: string, from: PoolSource, by: readonly string[]) => {
		const saved = library.songs[key];
		if (!saved) return;
		const known = pool.get(key);
		if (known) {
			if (known.from === from) for (const name of by) if (!known.by.some((n) => sameSinger(n, name))) known.by.push(name);
			return;
		}
		const song = songOf(saved);
		pool.set(key, { song, from, by: [...by], ready: ready(song) });
	};
	if (party.spinFavorites) for (const favorite of library.favorites) add(favorite.key, 'favorites', favorite.by);
	if (party.spinSung) for (const night of library.nights) for (const sung of night.sung) add(sung.key, 'sung', sung.singers);
	return [...pool.values()].filter((song) => song.ready || party.spinNotReady);
}
