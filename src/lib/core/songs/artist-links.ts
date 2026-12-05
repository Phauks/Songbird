/**
 * Ways out of an artist's page to other artists (approved mockup, Trevor 2026-12-05: "can we make
 * genres clickable on an artist page to see other artists? Is there a way to show similar artists
 * when on an artist page"; https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-lyrics-artists).
 *
 * - Similar artists: ListenBrainz's similar artists (https://labs.api.listenbrainz.org, CC0, no
 *   key), the data suggestions already use (src/lib/core/suggest/sources.ts).
 * - A genre: artists MusicBrainz users tagged with it (artist search `tag:"…"`,
 *   https://musicbrainz.org/doc/MusicBrainz_API/Search, core data CC0), most listened first by
 *   ListenBrainz's artist popularity (`POST /1/popularity/artist`,
 *   https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html). Tags are made by
 *   people, so artists with few listeners are left out (our own rule against odd tags).
 *
 * Both give names, which are then found in Deezer's artist search, so a tap opens the same artist
 * pages as search. Pure TypeScript.
 */
import { artistFromDeezer, type ArtistRef } from './browse.ts';
import { foldForSearch } from '../languages/text.ts';

/** Artists shown under Similar artists, and on a genre's page (our own numbers). */
export const SIMILAR_SHOWN = 12;
export const GENRE_SHOWN = 24;
/** Fewest ListenBrainz listeners for an artist on a genre's page (our own number). */
export const GENRE_MIN_LISTENERS = 1000;

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/** A genre's name from a page address or a chip: trimmed, lower case, at most 60 characters; null when empty or odd. */
export function genreName(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const name = value.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
	return name && !/["\\]/.test(name) ? name : null;
}

/** The genres an artist's page lists (AboutFact "genres", joined with ", "). */
export function genreNames(value: string): string[] {
	return value
		.split(',')
		.map((name) => genreName(name))
		.filter((name): name is string => !!name);
}

export interface TaggedArtist {
	mbid: string;
	name: string;
}

/** Artists from a MusicBrainz artist search, in its order, each once. */
export function taggedArtists(value: unknown): TaggedArtist[] {
	const artists = record(value)?.artists;
	if (!Array.isArray(artists)) return [];
	const seen = new Set<string>();
	const out: TaggedArtist[] = [];
	for (const item of artists) {
		const artist = record(item);
		const mbid = artist?.id;
		const name = artist?.name;
		if (typeof mbid !== 'string' || !MBID.test(mbid) || typeof name !== 'string' || !name || seen.has(mbid)) continue;
		seen.add(mbid);
		out.push({ mbid, name: name.slice(0, 200) });
	}
	return out;
}

/**
 * Tagged artists, most listened first by ListenBrainz's `POST /1/popularity/artist` answer,
 * leaving out those with fewer than `minListeners` listeners, at most `limit`.
 */
export function mostListened(artists: readonly TaggedArtist[], popularity: unknown, minListeners = GENRE_MIN_LISTENERS, limit = GENRE_SHOWN): TaggedArtist[] {
	const counts = new Map<string, { listens: number; listeners: number }>();
	if (Array.isArray(popularity)) {
		for (const item of popularity) {
			const row = record(item);
			if (typeof row?.artist_mbid !== 'string') continue;
			const listens = typeof row.total_listen_count === 'number' ? row.total_listen_count : 0;
			const listeners = typeof row.total_user_count === 'number' ? row.total_user_count : 0;
			counts.set(row.artist_mbid, { listens, listeners });
		}
	}
	return artists
		.filter((artist) => (counts.get(artist.mbid)?.listeners ?? 0) >= minListeners)
		.sort((a, b) => (counts.get(b.mbid)?.listens ?? 0) - (counts.get(a.mbid)?.listens ?? 0))
		.slice(0, limit);
}

/** The artist with exactly this name (folded) in a Deezer `/search/artist` answer; null when none. */
export function deezerArtistNamed(value: unknown, name: string): ArtistRef | null {
	const data = record(value)?.data;
	if (!Array.isArray(data)) return null;
	const want = foldForSearch(name);
	for (const item of data) {
		const found = record(item);
		if (typeof found?.name === 'string' && foldForSearch(found.name) === want) return artistFromDeezer(found);
	}
	return null;
}

/** Found artists in order, each once, leaving out the page's own artist and the ones not found. */
export function artistStrip(found: readonly (ArtistRef | null)[], except?: string): ArtistRef[] {
	const seen = new Set<string>(except ? [except] : []);
	const out: ArtistRef[] = [];
	for (const artist of found) {
		if (!artist || seen.has(artist.id)) continue;
		seen.add(artist.id);
		out.push(artist);
	}
	return out;
}
