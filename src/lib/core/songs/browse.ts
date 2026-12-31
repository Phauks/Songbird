/**
 * Browsing the catalogue by artist and album, and a song's own page (Trevor, 2026-12-04:
 * "should be able to search by album and artist, and open an album, artist, or song page").
 * Deezer's public API has everything needed without a key: artist and album search, an
 * artist's top songs and albums, an album's songs, and a track with its artist and album
 * (https://developers.deezer.com/api, each tried for ABBA on 2026-12-04). This file reads those
 * answers into small shapes the screens show; the relay adapter fetches them. Pure TypeScript.
 */
import { colorsFor, dedupeSongs, songFromDeezer } from './catalog.ts';
import type { Song } from './songs.ts';
import { playlistsFromSearch, type ListTile } from './discover.ts';
import { matchesAllWords } from '../languages/text.ts';

export interface ArtistRef {
	/** `deezer-artist:<id>`. */
	id: string;
	name: string;
	/** Picture address (https), when the catalogue has one. */
	picture?: string;
	colors: readonly [string, string];
}

export interface AlbumRef {
	/** `deezer-album:<id>`. */
	id: string;
	title: string;
	artist?: string;
	/** Cover address (https), when the catalogue has one. */
	cover?: string;
	/** Release year, when known. */
	year?: number;
	colors: readonly [string, string];
}

export interface ArtistPage {
	artist: ArtistRef;
	top: Song[];
	albums: AlbumRef[];
	/** How many albums the catalogue lists, which can be more than `albums` shows. */
	albumCount?: number;
}

export interface AlbumPage {
	album: AlbumRef;
	songs: Song[];
	/** Whole album length in seconds. */
	duration: number;
}

export interface SongPage {
	song: Song;
	artist?: ArtistRef;
	album?: AlbumRef;
	/** Other songs by the same artist, the song itself left out. */
	more: Song[];
	/**
	 * The album's other songs in album order, each with its track number (Trevor, 2026-12-04:
	 * "when on a song, if it is in an album, should show other songs in the album").
	 */
	albumSongs?: { number: number; song: Song }[];
}

/** What search shows beside songs. */
export interface BrowseResults {
	artists: ArtistRef[];
	albums: AlbumRef[];
	/** Deezer playlists for the words (discover.ts playlistsFromSearch). */
	playlists: ListTile[];
}

const ARTIST_ID = /^deezer-artist:(\d{1,20})$/;
const ALBUM_ID = /^deezer-album:(\d{1,20})$/;
const SONG_ID = /^deezer:(\d{1,20})$/;

/** The Deezer number in a browse id, or null for anything else. */
export function deezerArtistNumber(id: string): string | null {
	return ARTIST_ID.exec(id)?.[1] ?? null;
}
export function deezerAlbumNumber(id: string): string | null {
	return ALBUM_ID.exec(id)?.[1] ?? null;
}
export function deezerSongNumber(id: string): string | null {
	return SONG_ID.exec(id)?.[1] ?? null;
}

/**
 * The page on deezer.com for an artist, album or song id from Deezer's catalogue, or null for
 * anything else (Trevor, 2026-12-09: link out to source pages). Deezer's own addresses:
 * https://www.deezer.com/artist/27, /album/302127, /track/3135556.
 */
export function deezerPageUrl(id: string): string | null {
	const artist = deezerArtistNumber(id);
	if (artist) return `https://www.deezer.com/artist/${artist}`;
	const album = deezerAlbumNumber(id);
	if (album) return `https://www.deezer.com/album/${album}`;
	const song = deezerSongNumber(id);
	return song ? `https://www.deezer.com/track/${song}` : null;
}

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function https(value: unknown): string | undefined {
	return typeof value === 'string' && value.startsWith('https://') ? value : undefined;
}

function idOf(value: unknown): string | null {
	return typeof value === 'number' || (typeof value === 'string' && /^\d{1,20}$/.test(value)) ? String(value) : null;
}

/** Reads one artist from Deezer; anything missing or odd gives null. */
export function artistFromDeezer(value: unknown): ArtistRef | null {
	const artist = record(value);
	const number = idOf(artist?.id);
	if (!artist || !number || typeof artist.name !== 'string' || !artist.name) return null;
	const id = `deezer-artist:${number}`;
	const out: ArtistRef = { id, name: artist.name.slice(0, 200), colors: colorsFor(id) };
	const picture = https(artist.picture_medium);
	if (picture) out.picture = picture;
	return out;
}

/** Reads one album from Deezer; `artist` stands in when the album does not name one. */
export function albumFromDeezer(value: unknown, artist?: string): AlbumRef | null {
	const album = record(value);
	const number = idOf(album?.id);
	if (!album || !number || typeof album.title !== 'string' || !album.title) return null;
	const id = `deezer-album:${number}`;
	const out: AlbumRef = { id, title: album.title.slice(0, 200), colors: colorsFor(id) };
	const name = record(album.artist)?.name;
	if (typeof name === 'string' && name) out.artist = name.slice(0, 200);
	else if (artist) out.artist = artist;
	const cover = https(album.cover_medium);
	if (cover) out.cover = cover;
	const year = typeof album.release_date === 'string' ? Number(album.release_date.slice(0, 4)) : NaN;
	if (Number.isInteger(year) && year > 1800 && year < 3000) out.year = year;
	return out;
}

function list(value: unknown): unknown[] {
	const data = record(value)?.data;
	return Array.isArray(data) ? data : [];
}

function present<T>(item: T | null): item is T {
	return item !== null;
}

/**
 * Artists and albums from Deezer's `/search/artist` and `/search/album` answers. Albums whose
 * title or artist has every word typed come first, in Deezer's order: Deezer's album search
 * also matches song titles inside albums, so "abba" brought up Abbey Road ahead of ABBA Gold
 * (tried 2026-12-04).
 */
export function browseResults(artists: unknown, albums: unknown, query = '', limit = 6, playlists: unknown = null): BrowseResults {
	const found = list(albums)
		.map((album) => albumFromDeezer(album))
		.filter(present);
	const named = (album: AlbumRef) => !query || matchesAllWords(`${album.title} ${album.artist ?? ''}`, query);
	return {
		artists: list(artists).map(artistFromDeezer).filter(present).slice(0, limit),
		albums: [...found.filter(named), ...found.filter((album) => !named(album))].slice(0, limit),
		playlists: playlistsFromSearch(playlists, query, limit)
	};
}

/** An artist's page from `/artist/<id>`, `/artist/<id>/top` and `/artist/<id>/albums`. */
export function artistPage(artist: unknown, top: unknown, albums: unknown): ArtistPage | null {
	const ref = artistFromDeezer(artist);
	if (!ref) return null;
	const page: ArtistPage = {
		artist: ref,
		top: dedupeSongs(list(top).map(songFromDeezer).filter(present)),
		albums: list(albums)
			.map((album) => albumFromDeezer(album, ref.name))
			.filter(present)
	};
	const count = record(artist)?.nb_album;
	if (typeof count === 'number' && count >= 0) page.albumCount = count;
	return page;
}

/**
 * An album's page from `/album/<id>`. Its track list leaves out each track's album, so the
 * album's own title and cover are put back on every song.
 */
export function albumPage(value: unknown): AlbumPage | null {
	const ref = albumFromDeezer(value);
	if (!ref) return null;
	const album = record(value)!;
	const songs = list(album.tracks)
		.map((track) => {
			const own = record(track);
			return songFromDeezer(own ? { ...own, album: { title: album.title, cover_medium: album.cover_medium } } : track);
		})
		.filter(present);
	const duration = typeof album.duration === 'number' && album.duration > 0 ? album.duration : songs.reduce((sum, song) => sum + song.duration, 0);
	return { album: ref, songs, duration };
}

/** A song's page from `/track/<id>`, its artist's `/artist/<id>/top` and its `/album/<id>`. */
export function songPage(track: unknown, top: unknown, album: unknown = null): SongPage | null {
	const song = songFromDeezer(track);
	if (!song) return null;
	const own = record(track)!;
	const page: SongPage = {
		song,
		more: dedupeSongs(list(top).map(songFromDeezer).filter(present)).filter((other) => other.id !== song.id && other.title !== song.title)
	};
	const artist = artistFromDeezer(own.artist);
	if (artist) page.artist = artist;
	const ref = albumFromDeezer(own.album, song.artist);
	if (ref) page.album = ref;
	const full = album ? albumPage(album) : null;
	if (full && ref && full.album.id === ref.id) {
		const others = full.songs.map((other, index) => ({ number: index + 1, song: other })).filter(({ song: other }) => other.id !== song.id);
		if (others.length) page.albumSongs = others;
	}
	return page;
}

/** The Deezer album number of a `/track/<id>` answer, or null. */
export function deezerAlbumOfTrack(track: unknown): string | null {
	return idOf(record(record(track)?.album)?.id);
}

/** Songs shown above the artists, albums and playlists: about what fits on a guest's screen, and full rows in one, two or three columns (our own pick). */
export const FIRST_SONGS = 6;

/**
 * The order of a search that shows everything: the best songs first, since most searches are for a
 * song, then the artists, albums and playlists (`cards`), then the rest of the songs (Trevor,
 * 2026-12-31). With no cards to show, all the songs are one list.
 */
export function songsFirst<T>(songs: readonly T[], cards: boolean): { first: readonly T[]; rest: readonly T[] } {
	return cards ? { first: songs.slice(0, FIRST_SONGS), rest: songs.slice(FIRST_SONGS) } : { first: songs, rest: [] };
}
