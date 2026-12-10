/**
 * A song's lyrics for its page, from LRCLIB (src/lib/core/songs/song-lyrics.ts;
 * https://lrclib.net/docs): free, no key, and it asks clients to name themselves in the
 * User-Agent. Asked through the same polite client as the other open data (about.ts).
 *
 *   GET /api/browse/lyrics?title=…&artist=…&album=…&duration=…
 *
 * and, for the host's Lyrics details, the entry song prep would time (`lrclibFound`).
 */
import type { LyricsEntrySource, LyricsSource } from '../../src/lib/core/ports.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { foundFromRecord, pickLrclib, type FoundLyrics } from '../../src/lib/core/lyrics/found.ts';
import { lyricsFromLrclib, type SongLyrics } from '../../src/lib/core/songs/song-lyrics.ts';
import { openData } from './about.ts';
import type { PoliteFetch } from './suggest-sources.ts';

const LRCLIB = 'https://lrclib.net/api';

/**
 * The LRCLIB entry song prep would time (src/lib/core/lyrics/found.ts `pickLrclib`, the same rule
 * as lyrics/src/lrclib.rs `find`): `/api/get`'s exact match when it has word starts or says the
 * song is instrumental, else the pick among it and `/api/search`'s hits. Null for no entry,
 * undefined when LRCLIB did not answer.
 */
async function lrclibEntry(song: Pick<Song, 'title' | 'artist' | 'album' | 'duration'>, web: PoliteFetch): Promise<unknown> {
	const params = new URLSearchParams({ track_name: song.title, artist_name: song.artist });
	if (song.album) params.set('album_name', song.album);
	if (song.duration > 0) params.set('duration', String(Math.round(song.duration)));
	const exact = await web.json(`${LRCLIB}/get?${params}`);
	const hit = foundFromRecord(exact, song.duration);
	if (hit.found && (hit.instrumental || hit.wordTimes)) return exact;
	const search = await web.json(`${LRCLIB}/search?${new URLSearchParams({ track_name: song.title, artist_name: song.artist })}`);
	if (search === null && !hit.found) return undefined;
	return pickLrclib(exact, search, song.duration > 0 ? song.duration : undefined);
}

/** The song page shows the entry song prep would time, so the page and Lyrics details agree. */
export class LrclibLyrics implements LyricsSource {
	constructor(private readonly web: PoliteFetch = openData) {}

	async find(song: Pick<Song, 'title' | 'artist' | 'album' | 'duration'>): Promise<SongLyrics | null> {
		return lyricsFromLrclib(await lrclibEntry(song, this.web));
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

/**
 * The LRCLIB entry song prep would time, as Lyrics details show it before the words are timed
 * (src/lib/core/lyrics/found.ts, the same rule as lyrics/src/lrclib.rs). Null when LRCLIB did not
 * answer.
 */
export async function lrclibFound(song: Pick<Song, 'title' | 'artist' | 'album' | 'duration'>, web: PoliteFetch = openData): Promise<FoundLyrics | null> {
	const entry = await lrclibEntry(song, web);
	return entry === undefined ? null : foundFromRecord(entry, song.duration);
}

export const lyricsEntries: LyricsEntrySource = { entry: (song) => lrclibFound(song) };
