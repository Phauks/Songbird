/**
 * A song's lyrics for its page, from LRCLIB (src/lib/core/songs/song-lyrics.ts;
 * https://lrclib.net/docs): free, no key, and it asks clients to name themselves in the
 * User-Agent. Asked through the same polite client as the other open data (about.ts).
 *
 *   GET /api/browse/lyrics?title=…&artist=…&album=…&duration=…
 */
import type { LyricsSource } from '../../src/lib/core/ports.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { bestLrclibHit, lyricsFromLrclib, type SongLyrics } from '../../src/lib/core/songs/song-lyrics.ts';
import { openData } from './about.ts';
import type { PoliteFetch } from './suggest-sources.ts';

const LRCLIB = 'https://lrclib.net/api';

export class LrclibLyrics implements LyricsSource {
	constructor(private readonly web: PoliteFetch = openData) {}

	async find(song: Pick<Song, 'title' | 'artist' | 'album' | 'duration'>): Promise<SongLyrics | null> {
		const params = new URLSearchParams({ track_name: song.title, artist_name: song.artist });
		if (song.album) params.set('album_name', song.album);
		if (song.duration > 0) params.set('duration', String(Math.round(song.duration)));
		const exact = lyricsFromLrclib(await this.web.json(`${LRCLIB}/get?${params}`));
		if (exact) return exact;
		const search = new URLSearchParams({ track_name: song.title, artist_name: song.artist });
		return lyricsFromLrclib(bestLrclibHit(await this.web.json(`${LRCLIB}/search?${search}`), song));
	}
}

export const lyrics: LyricsSource = new LrclibLyrics();

/** A song's lyrics; kept a day. `{ lyrics: null }` when LRCLIB has none. */
export async function lyricsResponse(url: URL, source: LyricsSource = lyrics): Promise<Response> {
	const song = {
		title: (url.searchParams.get('title') ?? '').trim().slice(0, 200),
		artist: (url.searchParams.get('artist') ?? '').trim().slice(0, 200),
		album: (url.searchParams.get('album') ?? '').trim().slice(0, 200) || undefined,
		duration: Math.max(0, Math.min(3600, Number(url.searchParams.get('duration')) || 0))
	};
	if (!song.title || !song.artist) return Response.json({ error: 'bad-request' }, { status: 400 });
	try {
		return Response.json({ lyrics: await source.find(song) }, { headers: { 'cache-control': 'max-age=86400' } });
	} catch {
		return Response.json({ error: 'lyrics-down' }, { status: 502, headers: { 'cache-control': 'no-store' } });
	}
}
