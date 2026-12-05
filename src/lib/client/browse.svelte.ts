// Artist, album and song pages (approved "Add menu and browsing" mockup, Trevor 2026-12-04:
// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse). One stack of open pages per
// screen, so Back goes to the page before. The relay answers /api/browse* from the catalogue
// (relay/src/browse.ts); "about" comes from MusicBrainz and Wikipedia (relay/src/about.ts).
import type { About } from '#lib/core/songs/about.ts';
import { deezerSongNumber, type AlbumPage, type ArtistPage, type ArtistRef, type BrowseResults, type SongPage } from '#lib/core/songs/browse.ts';
import type { SongLyrics } from '#lib/core/songs/song-lyrics.ts';
import type { ListKind } from '#lib/core/songs/discover.ts';
import type { Song } from '#lib/core/songs/songs.ts';

export type BrowseKind = 'artist' | 'album' | 'song';

/** An artist, album or song page. */
export interface PageTarget {
	kind: BrowseKind;
	id: string;
	/** An artist's full list of songs or albums ("Show all"), on the same page data. */
	all?: 'songs' | 'albums';
}

/**
 * What Back steps through: catalogue pages, Discover's lists (an editor playlist, a genre's chart
 * or a country's chart, src/lib/core/songs/discover.ts) and the full suggestions list.
 */
export type BrowseTarget =
	| PageTarget
	| { kind: ListKind; id: string; all?: undefined }
	| { kind: 'suggested'; id: ''; all?: undefined }
	/** The artists of a genre from an artist's page (src/lib/core/songs/artist-links.ts); `id` is the genre's name. */
	| { kind: 'tag'; id: string; all?: undefined };

/** True for an artist, album or song page. */
export function isPage(target: BrowseTarget): target is PageTarget {
	return target.kind === 'artist' || target.kind === 'album' || target.kind === 'song';
}

export interface BrowsePages {
	artist: ArtistPage;
	album: AlbumPage;
	song: SongPage;
}

/** Pages already fetched this visit, by `kind:id`. They change slowly; the relay caches them too. */
const pages = new Map<string, Promise<unknown>>();

async function getJson<T>(path: string): Promise<T | null> {
	try {
		const response = await fetch(path);
		if (!response.ok) return null;
		return (await response.json()) as T;
	} catch {
		return null;
	}
}

/** One page; null when the catalogue has no such page or cannot be reached. */
export function loadPage<K extends BrowseKind>(kind: K, id: string): Promise<BrowsePages[K] | null> {
	const key = `${kind}:${id}`;
	let page = pages.get(key) as Promise<BrowsePages[K] | null> | undefined;
	if (!page) {
		page = getJson<BrowsePages[K]>(`/api/browse/${kind}?id=${encodeURIComponent(id)}`);
		pages.set(key, page);
		// A failed load is tried again next time.
		void page.then((found) => found ?? pages.delete(key));
	}
	return page;
}

/** Artists and albums that match a search. */
export async function findBrowse(query: string): Promise<BrowseResults | null> {
	return getJson<BrowseResults>(`/api/browse?q=${encodeURIComponent(query.slice(0, 100))}`);
}

/** More about an artist or album; null when the open sources know nothing about it. */
export function loadAbout(id: string, name: string, artist?: string): Promise<About | null> {
	const params = new URLSearchParams({ id, name });
	if (artist) params.set('artist', artist);
	return getJson<About>(`/api/browse/about?${params}`);
}

/** Answers that change slowly, kept for the visit by address; a failed one is asked again next time. */
const kept = new Map<string, Promise<unknown>>();
function keep<T>(path: string): Promise<T | null> {
	let answer = kept.get(path) as Promise<T | null> | undefined;
	if (!answer) {
		answer = getJson<T>(path);
		kept.set(path, answer);
		void answer.then((found) => found ?? kept.delete(path));
	}
	return answer;
}

/** A song's lyrics for its page: null when none are found, undefined when they could not be asked. */
export async function loadLyrics(song: Pick<Song, 'title' | 'artist' | 'album' | 'duration'>): Promise<SongLyrics | null | undefined> {
	const params = new URLSearchParams({ title: song.title, artist: song.artist, duration: String(Math.round(song.duration || 0)) });
	if (song.album) params.set('album', song.album);
	const answer = await keep<{ lyrics: SongLyrics | null }>(`/api/browse/lyrics?${params}`);
	return answer ? answer.lyrics : undefined;
}

/** Artists like this one; null when they could not be asked. */
export async function loadSimilar(artist: Pick<ArtistRef, 'id' | 'name'>): Promise<ArtistRef[] | null> {
	const answer = await keep<{ artists: ArtistRef[] }>(`/api/browse/similar?${new URLSearchParams({ id: artist.id, name: artist.name })}`);
	return answer ? answer.artists : null;
}

/** A genre's artists, most listened first; null when they could not be asked. */
export async function loadGenreArtists(name: string): Promise<ArtistRef[] | null> {
	const answer = await keep<{ artists: ArtistRef[] }>(`/api/browse/tag?${new URLSearchParams({ name })}`);
	return answer ? answer.artists : null;
}

/** Whether a song can open its own page (songs from the Deezer catalogue). */
export function hasSongPage(song: Pick<Song, 'id'>): boolean {
	return deezerSongNumber(song.id) !== null;
}

class Browsing {
	stack = $state<BrowseTarget[]>([]);
	/** The page in view, or null when no page is open. */
	current = $derived<BrowseTarget | null>(this.stack.at(-1) ?? null);

	open(target: BrowseTarget) {
		const top = this.stack.at(-1);
		if (top?.kind === target.kind && top.id === target.id && top.all === target.all) return;
		this.stack = [...this.stack, target];
	}

	/** Opens the artist or album of a song, found from the song's own page. */
	async openFrom(song: Song, kind: 'artist' | 'album') {
		const page = await loadPage('song', song.id);
		const ref = page?.[kind];
		if (ref) this.open({ kind, id: ref.id });
	}

	back() {
		this.stack = this.stack.slice(0, -1);
	}

	close() {
		this.stack = [];
	}
}

export const browsing = new Browsing();
