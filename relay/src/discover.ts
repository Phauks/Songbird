/**
 * Discover's song lists for the relay (src/lib/core/songs/discover.ts), from Deezer's public API,
 * which needs no key (https://developers.deezer.com/api):
 *
 *   GET /api/browse/playlists       the editor playlists for singing, as tiles
 *   GET /api/browse/genres          Deezer's genres, as tiles
 *   GET /api/browse/playlist?id=…   a Deezer playlist with its songs: one of those, or one found
 *                                   in search (src/browse.ts)
 *   GET /api/browse/genre?id=…      a genre's chart
 *
 * A playlist id must be a Deezer number, so only Deezer's public playlist answer is fetched.
 */
import type { SongLists } from '../../src/lib/core/ports.ts';
import {
	SINGING_PLAYLISTS,
	genreListFromDeezer,
	genresFromDeezer,
	isListId,
	playlistFromDeezer,
	playlistTileFromDeezer,
	type ListTile,
	type SongList
} from '../../src/lib/core/songs/discover.ts';

import { withPlayableTracks } from './playable.ts';

const API = 'https://api.deezer.com';

async function get(path: string): Promise<unknown> {
	const response = await fetch(API + path, { signal: AbortSignal.timeout(6000) });
	if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
	return response.json();
}

/** Tiles kept in this worker for six hours: editors change them about weekly (our own choice). */
const KEEP_MS = 6 * 60 * 60 * 1000;

export class DeezerLists implements SongLists {
	#tiles = new Map<string, { at: number; tiles: ListTile[] }>();

	async #kept(key: string, load: () => Promise<ListTile[]>): Promise<ListTile[]> {
		const kept = this.#tiles.get(key);
		if (kept && Date.now() - kept.at < KEEP_MS) return kept.tiles;
		const tiles = await load();
		if (tiles.length) this.#tiles.set(key, { at: Date.now(), tiles });
		return tiles;
	}

	playlists(): Promise<ListTile[]> {
		return this.#kept('playlists', async () => {
			// One playlist failing leaves it out; the rest still show.
			const found = await Promise.all(SINGING_PLAYLISTS.map((id) => get(`/playlist/${id}`).then(playlistTileFromDeezer, () => null)));
			return found.filter((tile): tile is ListTile => tile !== null);
		});
	}

	genres(): Promise<ListTile[]> {
		return this.#kept('genres', async () => genresFromDeezer(await get('/genre')));
	}

	async playlist(id: string): Promise<SongList | null> {
		// Tracks Deezer has taken down are swapped for a take that plays (src/playable.ts).
		return isListId(id) ? playlistFromDeezer(await withPlayableTracks(await get(`/playlist/${id}`))) : null;
	}

	async genre(id: string): Promise<SongList | null> {
		if (!isListId(id) || id === '0') return null;
		const [genre, tracks] = await Promise.all([get(`/genre/${id}`), get(`/chart/${id}/tracks?limit=100`)]);
		return genreListFromDeezer(genre, await withPlayableTracks(tracks));
	}
}

export const lists: SongLists = new DeezerLists();

const ROUTES = ['/api/browse/playlists', '/api/browse/genres', '/api/browse/playlist', '/api/browse/genre'];

/** True for a path this file answers. */
export function isDiscoverPath(path: string): boolean {
	return ROUTES.includes(path);
}

/** Answers Discover's paths. Tiles and lists are kept an hour on screens (our own choice). */
export async function discoverResponse(url: URL, source: SongLists = lists): Promise<Response> {
	const keep = { 'cache-control': 'max-age=3600' };
	try {
		if (url.pathname === '/api/browse/playlists') return Response.json(await source.playlists(), { headers: keep });
		if (url.pathname === '/api/browse/genres') return Response.json(await source.genres(), { headers: keep });
		const id = (url.searchParams.get('id') ?? '').slice(0, 24);
		const list = url.pathname === '/api/browse/playlist' ? await source.playlist(id) : url.pathname === '/api/browse/genre' ? await source.genre(id) : null;
		if (!list) return Response.json({ error: 'not-found' }, { status: 404, headers: keep });
		return Response.json(list, { headers: keep });
	} catch {
		return Response.json({ error: 'catalog-down' }, { status: 502, headers: { 'cache-control': 'no-store' } });
	}
}
