/**
 * Songs suggested for a playlist from what it already holds (Trevor, 2026-12-09: recommend
 * songs for a playlist from its contents). The playlist's most saved artists are the seeds; the
 * relay finds songs by each seed and by artists like it (relay/src/playlist-picks.ts), and these
 * rules pick which to show. Our own design: no outside service suggests songs for a list of
 * songs without an account.
 */
import { songKey } from './library.ts';
import type { Song } from './songs.ts';

/**
 * The most artists asked about. Each one costs the relay a MusicBrainz lookup, which MusicBrainz
 * limits to about one a second (relay/src/catalog-musicbrainz.ts), so five keeps the wait short.
 */
export const PICK_SEEDS = 5;
/** Songs shown under a playlist. */
export const PICKS_SHOWN = 10;
/** Fewest songs a playlist needs before it gets suggestions: one song says little about it. */
export const PICKS_MIN_SONGS = 2;
/** The longest artist name the relay accepts as a seed. */
export const SEED_NAME_MAX = 200;

const fold = (name: string) => name.trim().toLowerCase();

/** The artists a playlist holds most, the most songs first (ties: the one saved first). */
export function playlistSeeds(songs: readonly Pick<Song, 'artist'>[], limit = PICK_SEEDS): string[] {
	const counts = new Map<string, { name: string; count: number; order: number }>();
	for (const song of songs) {
		const name = song.artist.trim();
		if (!name) continue;
		const found = counts.get(fold(name));
		if (found) found.count++;
		else counts.set(fold(name), { name, count: 1, order: counts.size });
	}
	return [...counts.values()]
		.sort((x, y) => y.count - x.count || x.order - y.order)
		.slice(0, limit)
		.map((item) => item.name);
}

/** Seed names from a request: trimmed, cut, no repeats, at most PICK_SEEDS. */
export function cleanSeeds(names: readonly unknown[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const value of names) {
		if (typeof value !== 'string') continue;
		const name = value.trim().slice(0, SEED_NAME_MAX);
		if (!name || seen.has(fold(name))) continue;
		seen.add(fold(name));
		out.push(name);
		if (out.length === PICK_SEEDS) break;
	}
	return out;
}

/**
 * A song by its artist and title, without a note in brackets such as "(Remastered 2011)". One
 * song has a different catalogue id and recording code on each release, so the names are what
 * tells that a suggested song is already in the playlist.
 */
function nameKey(song: Pick<Song, 'title' | 'artist'>): string {
	const title = song.title.replace(/\s*[([][^)\]]*[)\]]/g, '');
	return `name:${fold(song.artist)}|${fold(title || song.title)}`;
}

/**
 * The songs to show: one from each seed's songs in turn, so every seed has a say. A song the
 * playlist already holds is left out, and so is a second copy of one song.
 */
export function playlistPicks(groups: readonly (readonly Song[])[], held: readonly Song[], limit = PICKS_SHOWN): Song[] {
	const seen = new Set(held.flatMap((song) => [songKey(song), nameKey(song)]));
	const picks: Song[] = [];
	const longest = groups.reduce((most, group) => Math.max(most, group.length), 0);
	for (let index = 0; index < longest && picks.length < limit; index++) {
		for (const group of groups) {
			const song = group[index];
			if (!song || seen.has(songKey(song)) || seen.has(nameKey(song))) continue;
			seen.add(songKey(song));
			seen.add(nameKey(song));
			picks.push(song);
			if (picks.length === limit) break;
		}
	}
	return picks;
}

/**
 * One seed's songs in the order they are offered: a song by an artist like the seed, then one of
 * the seed's own, and so on, so a playlist of one artist still meets new ones.
 */
export function mixSeedSongs(own: readonly Song[], similar: readonly (readonly Song[])[]): Song[] {
	const others: Song[] = [];
	const longest = similar.reduce((most, songs) => Math.max(most, songs.length), 0);
	for (let index = 0; index < longest; index++) for (const songs of similar) if (songs[index]) others.push(songs[index]);
	const out: Song[] = [];
	for (let index = 0; index < Math.max(own.length, others.length); index++) {
		if (others[index]) out.push(others[index]);
		if (own[index]) out.push(own[index]);
	}
	return out;
}
