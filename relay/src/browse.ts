/**
 * Browsing by artist and album for the relay, from Deezer's public API, which needs no key
 * (src/lib/core/songs/browse.ts; https://developers.deezer.com/api).
 *
 *   GET /api/browse?q=…            artists and albums for a search
 *   GET /api/browse/artist?id=…    an artist's top songs and albums
 *   GET /api/browse/album?id=…     an album's songs
 *   GET /api/browse/song?id=…      a song with its artist, album and more by the artist
 */
import type { CatalogBrowser } from '../../src/lib/core/ports.ts';
import {
	albumPage,
	artistPage,
	browseResults,
	deezerAlbumNumber,
	deezerArtistNumber,
	deezerSongNumber,
	songPage,
	type BrowseResults
} from '../../src/lib/core/songs/browse.ts';

const API = 'https://api.deezer.com';

async function get(path: string): Promise<unknown> {
	const response = await fetch(API + path, { signal: AbortSignal.timeout(6000) });
	if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
	return response.json();
}

export class DeezerBrowser implements CatalogBrowser {
	async find(query: string): Promise<BrowseResults> {
		const text = query.trim();
		if (!text) return { artists: [], albums: [] };
		const q = encodeURIComponent(text);
		const [artists, albums] = await Promise.all([get(`/search/artist?q=${q}&limit=6`), get(`/search/album?q=${q}&limit=6`)]);
		return browseResults(artists, albums);
	}

	async artist(id: string) {
		const number = deezerArtistNumber(id);
		if (!number) return null;
		const [artist, top, albums] = await Promise.all([get(`/artist/${number}`), get(`/artist/${number}/top?limit=10`), get(`/artist/${number}/albums?limit=50`)]);
		return artistPage(artist, top, albums);
	}

	async album(id: string) {
		const number = deezerAlbumNumber(id);
		return number ? albumPage(await get(`/album/${number}`)) : null;
	}

	async song(id: string) {
		const number = deezerSongNumber(id);
		if (!number) return null;
		const track = (await get(`/track/${number}`)) as { artist?: { id?: unknown } };
		const artist = typeof track?.artist?.id === 'number' ? track.artist.id : null;
		return songPage(track, artist === null ? null : await get(`/artist/${artist}/top?limit=6`));
	}
}

export const browser: CatalogBrowser = new DeezerBrowser();

const PAGES = { artist: 'artist', album: 'album', song: 'song' } as const;

/** Answers /api/browse and its pages. Catalogue answers change slowly, so screens may keep them five minutes. */
export async function browseResponse(url: URL, source: CatalogBrowser = browser): Promise<Response> {
	const kind = url.pathname === '/api/browse' ? 'find' : PAGES[url.pathname.slice('/api/browse/'.length) as keyof typeof PAGES];
	if (!kind) return new Response('Not found', { status: 404 });
	try {
		if (kind === 'find') {
			const results = await source.find((url.searchParams.get('q') ?? '').slice(0, 100));
			return Response.json(results, { headers: { 'cache-control': 'max-age=300' } });
		}
		const page = await source[kind]((url.searchParams.get('id') ?? '').slice(0, 64));
		if (!page) return Response.json({ error: 'not-found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
		return Response.json(page, { headers: { 'cache-control': 'max-age=300' } });
	} catch {
		return Response.json({ error: 'catalog-down' }, { status: 502, headers: { 'cache-control': 'no-store' } });
	}
}
