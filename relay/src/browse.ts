/**
 * Browsing by artist and album for the relay, from Deezer's public API, which needs no key
 * (src/lib/core/songs/browse.ts; https://developers.deezer.com/api).
 *
 *   GET /api/browse?q=…            artists, albums and playlists for a search
 *   GET /api/browse/artist?id=…    an artist's top songs and albums
 *   GET /api/browse/album?id=…     an album's songs
 *   GET /api/browse/song?id=…      a song with its artist, album and more by the artist
 *   GET /api/browse/about?id=…&name=…&artist=…
 *                                  more about an artist or album (src/about.ts), asked for
 *                                  after the page shows, since it can take a few seconds
 *   GET /api/browse/chart?id=…     a country's chart, and
 *   GET /api/browse/listens?…      a song's listen counts (src/charts.ts)
 *   GET /api/browse/playlists, genres, playlist?id=…, genre?id=…
 *                                  Discover's song lists (src/discover.ts)
 *   GET /api/browse/lyrics?…       a song's lyrics (src/song-lyrics.ts)
 *   GET /api/browse/similar?…, tag?name=…
 *                                  similar artists and a genre's artists (src/artist-links.ts)
 *   GET /api/browse/like?artist=…   songs suggested for a playlist (src/playlist-picks.ts)
 */
import type { AboutProvider, CatalogBrowser } from '../../src/lib/core/ports.ts';
import { about as aboutSource } from './about.ts';
import { artistLinksResponse } from './artist-links.ts';
import { playlistPicksResponse } from './playlist-picks.ts';
import { chartResponse, listensResponse } from './charts.ts';
import { discoverResponse, isDiscoverPath } from './discover.ts';
import { playableTrack } from './playable.ts';
import { lyricsResponse } from './song-lyrics.ts';
import {
	albumPage,
	artistPage,
	browseResults,
	deezerAlbumNumber,
	deezerAlbumOfTrack,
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
		if (!text) return { artists: [], albums: [], playlists: [] };
		const q = encodeURIComponent(text);
		// Playlists are an extra: artists and albums still show when that search fails.
		const [artists, albums, playlists] = await Promise.all([
			get(`/search/artist?q=${q}&limit=10`),
			get(`/search/album?q=${q}&limit=20`),
			get(`/search/playlist?q=${q}&limit=100`).catch(() => null)
		]);
		return browseResults(artists, albums, text, 10, playlists);
	}

	async artist(id: string) {
		const number = deezerArtistNumber(id);
		if (!number) return null;
		const [artist, top, albums] = await Promise.all([get(`/artist/${number}`), get(`/artist/${number}/top?limit=50`), get(`/artist/${number}/albums?limit=50`)]);
		return artistPage(artist, top, albums);
	}

	async album(id: string) {
		const number = deezerAlbumNumber(id);
		return number ? albumPage(await get(`/album/${number}`)) : null;
	}

	async song(id: string) {
		const number = deezerSongNumber(id);
		if (!number) return null;
		// A song Deezer has taken down (saved in a playlist or history before) shows the same song
		// in a release that plays, with its art, preview and album (src/playable.ts).
		const track = (await playableTrack(`/track/${number}`, get)) as { artist?: { id?: unknown } };
		const artist = typeof track?.artist?.id === 'number' ? track.artist.id : null;
		const album = deezerAlbumOfTrack(track);
		const [top, full] = await Promise.all([
			artist === null ? null : get(`/artist/${artist}/top?limit=6`),
			// The album is a nice extra: the page still shows when it fails.
			album === null ? null : get(`/album/${album}`).catch(() => null)
		]);
		return songPage(track, top, full);
	}
}

export const browser: CatalogBrowser = new DeezerBrowser();

const PAGES = { artist: 'artist', album: 'album', song: 'song' } as const;

/** Answers /api/browse and its pages. Catalogue answers change slowly, so screens may keep them five minutes. */
export async function browseResponse(url: URL, source: CatalogBrowser = browser, more: AboutProvider = aboutSource): Promise<Response> {
	if (url.pathname === '/api/browse/about') return aboutResponse(url, more);
	if (url.pathname === '/api/browse/chart') return chartResponse(url);
	if (url.pathname === '/api/browse/listens') return listensResponse(url);
	if (url.pathname === '/api/browse/lyrics') return lyricsResponse(url);
	if (url.pathname === '/api/browse/similar' || url.pathname === '/api/browse/tag') return artistLinksResponse(url);
	if (url.pathname === '/api/browse/like') return playlistPicksResponse(url);
	if (isDiscoverPath(url.pathname)) return discoverResponse(url);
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

/** More about an artist or album; kept a day, since it changes slowly and the lookups are slow. */
async function aboutResponse(url: URL, more: AboutProvider): Promise<Response> {
	const id = (url.searchParams.get('id') ?? '').slice(0, 64);
	const name = (url.searchParams.get('name') ?? '').slice(0, 200);
	const artist = (url.searchParams.get('artist') ?? '').slice(0, 200);
	try {
		const found = id.startsWith('deezer-artist:') ? await more.artist(id, name) : id.startsWith('deezer-album:') ? await more.album(id, name, artist) : null;
		if (!found) return Response.json({ error: 'not-found' }, { status: 404, headers: { 'cache-control': 'max-age=3600' } });
		return Response.json(found, { headers: { 'cache-control': 'max-age=86400' } });
	} catch {
		return Response.json({ error: 'about-down' }, { status: 502, headers: { 'cache-control': 'no-store' } });
	}
}
