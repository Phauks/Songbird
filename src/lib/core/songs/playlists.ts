/**
 * Playlists in the host's library (approved Library and Playlists mockups, Trevor 2026-12-04:
 * https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-library; 2026-12-05: "add playlist
 * functionality"). Anyone in the room can make a playlist and save songs to it; the host renames,
 * deletes and changes covers. Liked songs and History are not playlists here: the screens show
 * them as two fixed lists above these.
 *
 * Songs are kept by their library key (see SavedSong in library.ts); these rules only arrange
 * keys, so they need no catalogue data.
 */
import { normalizeName, sameSinger } from '../room/queue.ts';

export interface PlaylistSong {
	key: string;
	/** Who saved it. */
	by: string;
	at: number;
}

/** What a playlist's cover shows (approved cover mockup: four covers, one song, a random song, a color). */
export type PlaylistCover =
	| { kind: 'four' }
	| { kind: 'song'; key: string }
	| { kind: 'random' }
	| { kind: 'color'; color: PlaylistColor };

/** Theme colors a cover can take; screens map each to a token. */
export const PLAYLIST_COLORS = ['pink', 'violet', 'blue', 'gold', 'green'] as const;
export type PlaylistColor = (typeof PLAYLIST_COLORS)[number];

export interface Playlist {
	id: string;
	name: string;
	/** Who made it. */
	by: string;
	at: number;
	/** In the order they show, first saved first. */
	songs: PlaylistSong[];
	cover: PlaylistCover;
	/** A few words about it, shown under its name; left out when there are none. */
	description?: string;
}

/**
 * Playlists are kept in the host's library, and anyone in the room can make one and save songs to
 * it (Trevor, 2026-12-04). So these two have a limit where the host's own Liked songs and History
 * have none (Trevor, 2026-12-05: "why a limit?"): a guest device must not be able to fill the
 * host's library. The numbers are our own choice, well past any playlist a room would sing.
 */
export const MAX_PLAYLISTS = 100;
export const MAX_PLAYLIST_SONGS = 500;
/** A name fits on one line of a playlist's row at 320 px (our own choice). */
export const MAX_PLAYLIST_NAME = 60;
/**
 * The most letters a description keeps: a few sentences under the name, not a page. Every screen
 * is sent the playlists when one changes (relay/src/room-library.ts).
 */
export const MAX_PLAYLIST_DESCRIPTION = 300;

/** A playlist name with spaces tidied and cut to MAX_PLAYLIST_NAME; empty when nothing is left. */
export function cleanPlaylistName(text: string): string {
	return [...text.replace(/\s+/g, ' ').trim()].slice(0, MAX_PLAYLIST_NAME).join('').trim();
}

/** A description with spaces and line breaks tidied and cut to MAX_PLAYLIST_DESCRIPTION; empty when nothing is left. */
export function cleanPlaylistDescription(text: string): string {
	return [...text.replace(/\s+/g, ' ').trim()].slice(0, MAX_PLAYLIST_DESCRIPTION).join('').trim();
}

export type PlaylistChange = { ok: true; playlists: Playlist[] } | { ok: false; reason: 'playlist-name' | 'playlists-full' | 'playlist-gone' | 'playlist-full' };

/** Adds a new, empty playlist at the end of the list. */
export function makePlaylist(playlists: readonly Playlist[], id: string, name: string, by: string, now: number): PlaylistChange {
	const clean = cleanPlaylistName(name);
	if (!clean) return { ok: false, reason: 'playlist-name' };
	if (playlists.length >= MAX_PLAYLISTS) return { ok: false, reason: 'playlists-full' };
	return { ok: true, playlists: [...playlists, { id, name: clean, by: normalizeName(by), at: now, songs: [], cover: { kind: 'four' } }] };
}

function change(playlists: readonly Playlist[], id: string, edit: (playlist: Playlist) => Playlist | PlaylistChange): PlaylistChange {
	const index = playlists.findIndex((playlist) => playlist.id === id);
	if (index < 0) return { ok: false, reason: 'playlist-gone' };
	const result = edit(playlists[index]);
	if ('ok' in result) return result;
	return { ok: true, playlists: playlists.map((playlist, at) => (at === index ? result : playlist)) };
}

export function renamePlaylist(playlists: readonly Playlist[], id: string, name: string): PlaylistChange {
	const clean = cleanPlaylistName(name);
	if (!clean) return { ok: false, reason: 'playlist-name' };
	return change(playlists, id, (playlist) => ({ ...playlist, name: clean }));
}

/** Sets the words under a playlist's name; empty words take the description away. */
export function describePlaylist(playlists: readonly Playlist[], id: string, text: string): PlaylistChange {
	const clean = cleanPlaylistDescription(text);
	return change(playlists, id, (playlist) => {
		const { description: _old, ...rest } = playlist;
		return clean ? { ...rest, description: clean } : rest;
	});
}

export function deletePlaylist(playlists: readonly Playlist[], id: string): PlaylistChange {
	if (!playlists.some((playlist) => playlist.id === id)) return { ok: false, reason: 'playlist-gone' };
	return { ok: true, playlists: playlists.filter((playlist) => playlist.id !== id) };
}

/** Saves a song at the end of a playlist; a song already in it stays where it is. */
export function addToPlaylist(playlists: readonly Playlist[], id: string, key: string, by: string, now: number): PlaylistChange {
	return change(playlists, id, (playlist) => {
		if (playlist.songs.some((song) => song.key === key)) return playlist;
		if (playlist.songs.length >= MAX_PLAYLIST_SONGS) return { ok: false, reason: 'playlist-full' };
		return { ...playlist, songs: [...playlist.songs, { key, by: normalizeName(by), at: now }] };
	});
}

/**
 * Takes a song out of a playlist. The host can take out any song; anyone else only songs they
 * saved. A song cover that showed it goes back to four covers.
 */
export function removeFromPlaylist(playlists: readonly Playlist[], id: string, key: string, who: { host: boolean; name: string }): PlaylistChange {
	return change(playlists, id, (playlist) => {
		const song = playlist.songs.find((item) => item.key === key);
		if (!song) return playlist;
		if (!who.host && !sameSinger(song.by, who.name)) return { ok: false, reason: 'playlist-gone' };
		const cover = playlist.cover.kind === 'song' && playlist.cover.key === key ? { kind: 'four' as const } : playlist.cover;
		return { ...playlist, songs: playlist.songs.filter((item) => item.key !== key), cover };
	});
}

export function setPlaylistCover(playlists: readonly Playlist[], id: string, cover: PlaylistCover): PlaylistChange {
	return change(playlists, id, (playlist) => {
		if (cover.kind === 'song' && !playlist.songs.some((song) => song.key === cover.key)) return playlist;
		return { ...playlist, cover };
	});
}

/** Every song key any playlist holds, so the library keeps those songs. */
export function playlistKeys(playlists: readonly Playlist[]): string[] {
	return playlists.flatMap((playlist) => playlist.songs.map((song) => song.key));
}

/** What a cover knows of one song when it picks its pictures. */
export interface CoverSong {
	key: string;
	/** Left out when the caller does not know it. */
	artist?: string;
	/** The song's picture: its address, null when it has none, undefined while nobody has looked. */
	art?: string | null;
}

/**
 * The most songs whose pictures one cover looks up while it searches for four different ones. Each
 * look-up is a call from the relay to Deezer, which has a query quota (Deezer's FAQ for
 * developers, https://support.deezer.com/hc/en-gb/articles/360011538897), and the Songs place
 * shows every playlist's cover at once. Twelve is our own choice: three tries for each square.
 */
export const COVER_ART_CHECKS = 12;

/**
 * The songs for a cover of several pictures, so that no picture shows twice while the playlist has
 * enough different ones (Trevor, 2026-12-10: "for playlist, when possible, do not repeat album
 * art in the picture"). Taken in the playlist's order: first each song whose picture is known to
 * differ from those taken, or is not known yet and is by another artist (songs by one artist
 * often share an album; our own reasoning). Then songs by an artist already taken whose picture
 * is not known. A known repeat comes last, only when nothing else is left.
 */
export function differentCovers(songs: readonly CoverSong[], count = 4): string[] {
	const arts = new Set<string>();
	const artists = new Set<string>();
	const taken: number[] = [];
	const unsure: number[] = [];
	const repeats: number[] = [];
	for (const [index, song] of songs.entries()) {
		if (taken.length === count) break;
		const artist = (song.artist ?? '').trim().toLowerCase();
		if (typeof song.art === 'string' && arts.has(song.art)) {
			repeats.push(index);
		} else if (song.art === undefined && artists.has(artist)) {
			unsure.push(index);
		} else {
			if (typeof song.art === 'string') arts.add(song.art);
			artists.add(artist);
			taken.push(index);
		}
	}
	return [...taken, ...unsure, ...repeats]
		.slice(0, count)
		.sort((a, b) => a - b)
		.map((index) => songs[index].key);
}

/**
 * The songs whose art makes the cover: up to four, one, or none for a color. Four are four
 * different pictures when the songs say enough to tell (differentCovers); songs that say nothing
 * give the first four.
 */
export function coverKeys(playlist: { songs: readonly CoverSong[]; cover: PlaylistCover }, random: () => number = Math.random): string[] {
	const keys = playlist.songs.map((song) => song.key);
	switch (playlist.cover.kind) {
		case 'four':
			return differentCovers(playlist.songs);
		case 'song':
			return keys.includes(playlist.cover.key) ? [playlist.cover.key] : differentCovers(playlist.songs);
		case 'random':
			return keys.length ? [keys[Math.floor(random() * keys.length) % keys.length]] : [];
		case 'color':
			return [];
	}
}

/** One item picked at random, or undefined from an empty list. */
export function pickOne<T>(items: readonly T[], random: () => number = Math.random): T | undefined {
	return items.length ? items[Math.floor(random() * items.length) % items.length] : undefined;
}

/** Reads a saved playlist list loosely; anything malformed is dropped. */
export function upgradePlaylists(saved: unknown): Playlist[] {
	if (!Array.isArray(saved)) return [];
	return saved.flatMap((item): Playlist[] => {
		if (typeof item !== 'object' || item === null) return [];
		const input = item as Partial<Playlist>;
		if (typeof input.id !== 'string' || typeof input.name !== 'string' || !Array.isArray(input.songs)) return [];
		const songs = input.songs.filter(
			(song): song is PlaylistSong => typeof song === 'object' && song !== null && typeof song.key === 'string' && typeof song.by === 'string' && typeof song.at === 'number'
		);
		return [
			{
				id: input.id,
				name: input.name,
				by: typeof input.by === 'string' ? input.by : '',
				at: typeof input.at === 'number' ? input.at : 0,
				songs,
				cover: parseCover(input.cover) ?? { kind: 'four' },
				...(typeof input.description === 'string' && cleanPlaylistDescription(input.description) ? { description: cleanPlaylistDescription(input.description) } : {})
			}
		];
	});
}

/** A cover from a message or a saved file, or null when it is not one. */
export function parseCover(value: unknown): PlaylistCover | null {
	if (typeof value !== 'object' || value === null) return null;
	const cover = value as Record<string, unknown>;
	switch (cover.kind) {
		case 'four':
		case 'random':
			return { kind: cover.kind };
		case 'song':
			return typeof cover.key === 'string' && cover.key.length > 0 && cover.key.length <= 160 ? { kind: 'song', key: cover.key } : null;
		case 'color':
			return (PLAYLIST_COLORS as readonly unknown[]).includes(cover.color) ? { kind: 'color', color: cover.color as PlaylistColor } : null;
		default:
			return null;
	}
}
