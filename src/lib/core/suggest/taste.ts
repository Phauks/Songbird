/**
 * A singer's taste and tonight's songs, read from favorites and history (library.ts), for the
 * "You might like" list (rank.ts). Pure TypeScript.
 */
import { NIGHT_GAP_MS, songOf, type Library } from '../songs/library.ts';
import { sameSinger } from '../room/queue.ts';
import type { Song } from '../songs/songs.ts';
import { foldForSearch } from '../languages/text.ts';
import type { Taste } from './rank.ts';

/** Most artists kept per person, most recent first. */
export const MAX_TASTE_ARTISTS = 20;

/** What these people (one, or both of a duet) hearted and sang. */
export function tasteOf(library: Library, names: readonly string[]): Taste {
	const taste: Taste = { favorites: new Set(), artists: new Map(), sung: new Map() };
	const isThem = (who: string) => names.some((name) => sameSinger(who, name));
	const addArtist = (key: string) => {
		const song = library.songs[key];
		if (!song || taste.artists.size >= MAX_TASTE_ARTISTS) return;
		const folded = foldForSearch(song.artist);
		if (!taste.artists.has(folded)) taste.artists.set(folded, song.artist);
	};
	for (const favorite of library.favorites) {
		if (!favorite.by.some(isThem)) continue;
		taste.favorites.add(favorite.key);
		addArtist(favorite.key);
	}
	for (const night of library.nights)
		for (const sung of night.sung) {
			if (!sung.singers.some(isThem)) continue;
			// The recorded score is the best singer's; it is theirs only when they sang alone.
			const score = sung.singers.length === 1 && typeof sung.score === 'number' ? sung.score : null;
			const before = taste.sung.get(sung.key);
			taste.sung.set(sung.key, before == null ? score : score == null ? before : Math.max(before, score));
			addArtist(sung.key);
		}
	return taste;
}

/** How many times each song was sung tonight (the latest night, while it is still going). */
export function tonightCounts(library: Library, now: number): Map<string, number> {
	const counts = new Map<string, number>();
	const night = library.nights[0];
	if (!night || now - night.lastAt >= NIGHT_GAP_MS) return counts;
	for (const sung of night.sung) counts.set(sung.key, (counts.get(sung.key) ?? 0) + 1);
	return counts;
}

/** Everyone who sang tonight, in the order they first sang. */
export function singersTonight(library: Library, now: number): string[] {
	const night = library.nights[0];
	if (!night || now - night.lastAt >= NIGHT_GAP_MS) return [];
	const out: string[] = [];
	for (const sung of [...night.sung].reverse())
		for (const name of sung.singers) if (!out.some((other) => sameSinger(other, name))) out.push(name);
	return out;
}

/** Every song the library knows, playable again from its catalogue id. */
export function librarySongs(library: Library): { key: string; song: Song }[] {
	return Object.values(library.songs).map((saved) => ({ key: saved.key, song: songOf(saved) }));
}
