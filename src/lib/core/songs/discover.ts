/**
 * Discover: song lists nobody in the room made (approved Discover mockup, Trevor 2026-12-05:
 * "create a discover in the left side bar for charts and other non-user created playlists and
 * sources"; https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-discover).
 *
 * Playlists for singing are playlists made by Deezer's own editors, picked by hand for singing
 * along; each id was read with Deezer's public API, which needs no key, on 2026-12-05
 * (https://developers.deezer.com/api/playlist). Deezer's own list of top playlists
 * (`/chart/0/playlists`) was mostly lo-fi and piano that day, so it is not used. Genres are
 * Deezer's (`/genre`), and a genre opens its chart (`/chart/<genre>/tracks`,
 * https://developers.deezer.com/api/chart). Pure TypeScript.
 */
import { colorsFor, dedupeSongs, songFromDeezer } from './catalog.ts';
import type { Song } from './songs.ts';
import { foldForSearch, matchesAllWords } from '../languages/text.ts';

/** Deezer editor playlists for singing, in the order Discover shows them. */
export const SINGING_PLAYLISTS: readonly string[] = [
	'7280809544', // Karaoke Hits
	'8847611602', // Duets Essentials
	'867825522', // 80s Hits
	'878989033', // 90s Hits
	'248297032', // 00s Hits
	'8403360702', // 80s Ballads
	'8403350722', // 90s Ballads
	'8777319042', // 00s Ballads
	'1913763402', // 80s Party Hits
	'8873744282', // 90s Happy Hits
	'1977689462', // 00s Party Hits
	'7456464544', // Feel Good Classics
	'1282519785', // Girl Power
	'12327094931' // Love Featurings
];

/** A list of songs Discover opens: an editor playlist, a genre's chart or a country's chart. */
export type ListKind = 'playlist' | 'genre' | 'chart';

/** A playlist or genre as a tile, before it is opened. */
export interface ListTile {
	kind: ListKind;
	/** Deezer's number for it, or a chart's country code. */
	id: string;
	title: string;
	/** Picture address (https), when Deezer has one. */
	picture?: string;
	/** How many songs it holds, for playlists. */
	count?: number;
	/** The Deezer account that made a playlist, such as "Laeti - Deezer Pop Editor". */
	by?: string;
	/** A playlist's own words about itself, when its maker wrote any. */
	description?: string;
	colors: readonly [string, string];
}

/** The most letters of a Deezer playlist's description a screen is sent. */
export const LIST_DESCRIPTION_MAX = 500;

/** A Deezer playlist's page on deezer.com, for the link to its source. */
export function deezerPlaylistUrl(id: string): string | null {
	return isListId(id) ? `https://www.deezer.com/playlist/${id}` : null;
}

/** An open list: its songs in order. */
export interface SongList extends ListTile {
	songs: Song[];
	/** Whole length in seconds. */
	duration: number;
}

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function https(value: unknown): string | undefined {
	return typeof value === 'string' && value.startsWith('https://') ? value : undefined;
}

function numberId(value: unknown): string | null {
	return typeof value === 'number' || (typeof value === 'string' && /^\d{1,20}$/.test(value)) ? String(value) : null;
}

/** True for an id that can be a Deezer playlist or genre number. */
export function isListId(id: unknown): id is string {
	return typeof id === 'string' && /^\d{1,20}$/.test(id);
}

function songsOf(value: unknown): Song[] {
	const data = record(value)?.data;
	return Array.isArray(data) ? dedupeSongs(data.map(songFromDeezer).filter((song): song is Song => song !== null)) : [];
}

function total(songs: readonly Song[]): number {
	return songs.reduce((sum, song) => sum + song.duration, 0);
}

/** Reads Deezer's `/playlist/<id>` answer, which holds its tracks, into a tile; null when odd. */
export function playlistTileFromDeezer(value: unknown): ListTile | null {
	const playlist = record(value);
	const id = numberId(playlist?.id);
	if (!playlist || !id || typeof playlist.title !== 'string' || !playlist.title) return null;
	const tile: ListTile = { kind: 'playlist', id, title: playlist.title.slice(0, 200), colors: colorsFor(`deezer-playlist:${id}`) };
	const picture = https(playlist.picture_medium);
	if (picture) tile.picture = picture;
	if (typeof playlist.nb_tracks === 'number' && Number.isInteger(playlist.nb_tracks) && playlist.nb_tracks > 0) tile.count = playlist.nb_tracks;
	// A playlist names its maker as `creator`; a search hit as `user`.
	const by = record(playlist.creator)?.name ?? record(playlist.user)?.name;
	if (typeof by === 'string' && by) tile.by = by.slice(0, 100);
	// Deezer sends an empty string when the maker wrote nothing.
	const description = typeof playlist.description === 'string' ? playlist.description.replace(/\s+/g, ' ').trim() : '';
	if (description) tile.description = [...description].slice(0, LIST_DESCRIPTION_MAX).join('');
	return tile;
}

/** True for a playlist made by one of Deezer's own editors (their accounts carry Deezer's name). */
export function byDeezerEditors(tile: Pick<ListTile, 'by'>): boolean {
	return !!tile.by && /deezer/i.test(tile.by);
}

/** Reads Deezer's `/playlist/<id>` answer into the open playlist; null when odd. */
export function playlistFromDeezer(value: unknown): SongList | null {
	const tile = playlistTileFromDeezer(value);
	if (!tile) return null;
	const songs = songsOf(record(value)?.tracks);
	return { ...tile, count: songs.length, songs, duration: total(songs) };
}

/** Reads Deezer's `/genre` answer into tiles, leaving out "All" (genre 0), which is the whole chart. */
export function genresFromDeezer(value: unknown): ListTile[] {
	const data = record(value)?.data;
	if (!Array.isArray(data)) return [];
	const tiles: ListTile[] = [];
	for (const item of data) {
		const genre = record(item);
		const id = numberId(genre?.id);
		if (!genre || !id || id === '0' || typeof genre.name !== 'string' || !genre.name) continue;
		const tile: ListTile = { kind: 'genre', id, title: genre.name.slice(0, 100), colors: colorsFor(`deezer-genre:${id}`) };
		const picture = https(genre.picture_medium);
		if (picture) tile.picture = picture;
		tiles.push(tile);
	}
	return tiles;
}

/** A genre's chart from Deezer's `/genre/<id>` and `/chart/<id>/tracks` answers; null when odd. */
export function genreListFromDeezer(genre: unknown, tracks: unknown): SongList | null {
	const [tile] = genresFromDeezer({ data: [genre] });
	if (!tile) return null;
	const songs = songsOf(tracks);
	return { ...tile, count: songs.length, songs, duration: total(songs) };
}

/**
 * A song for "Add one at random": one not in the queue already, else any. `pick` gives a number
 * from 0 up to 1 (Math.random on screens; fixed in tests). Null for an empty list.
 */
export function randomSong(songs: readonly Song[], queued: (song: Song) => boolean, pick: () => number): Song | null {
	const fresh = songs.filter((song) => !queued(song));
	const from = fresh.length ? fresh : songs;
	if (!from.length) return null;
	return from[Math.min(from.length - 1, Math.floor(pick() * from.length))];
}

/** Fewest songs a playlist made by a Deezer listener needs to show in search (our own pick). */
export const MIN_SEARCH_PLAYLIST_SONGS = 10;

/**
 * Playlists for search words from Deezer's `/search/playlist` answer (Trevor, 2026-12-05: "are
 * there playlists we can make searchable as well?"). Deezer gives listeners' playlists first, many
 * of them tiny ("Abba", 2 songs; tried 2026-12-05), and has no order that helps. So playlists by
 * Deezer's own editors (an account named "… Deezer … Editor", "Deezer Artist Editor") whose title
 * has every word typed come first, then listeners' playlists with every word in the title and at
 * least MIN_SEARCH_PLAYLIST_SONGS songs, each in Deezer's order. Our own ranking.
 */
export function playlistsFromSearch(value: unknown, query: string, limit = 10): ListTile[] {
	const data = record(value)?.data;
	if (!Array.isArray(data) || !query.trim()) return [];
	const editors: ListTile[] = [];
	const others: ListTile[] = [];
	// One listener often saves the same playlist several times (three "ABBA" by one account, 2026-12-05).
	const seen = new Set<string>();
	for (const item of data) {
		const tile = playlistTileFromDeezer(item);
		if (!tile || !matchesAllWords(tile.title, query)) continue;
		const same = `${foldForSearch(tile.title)}\u0000${tile.by ?? ''}`;
		if (seen.has(same)) continue;
		seen.add(same);
		if (byDeezerEditors(tile)) editors.push(tile);
		else if ((tile.count ?? 0) >= MIN_SEARCH_PLAYLIST_SONGS) others.push(tile);
	}
	return [...editors, ...others].slice(0, limit);
}
