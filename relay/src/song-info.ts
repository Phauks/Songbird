/**
 * A song's album and the year the song first came out, for the host's queue rows
 * (src/lib/core/songs/song-info.ts; Trevor, 2026-12-10). The album is the one Deezer lists for
 * the track, the same look-up as its cover (src/previews.ts). The year is the song's first
 * release in MusicBrainz, found by the track's ISRC, because Deezer's dates are those of the
 * edition it lists (song-info.ts has the check). MusicBrainz is asked through the relay's one
 * polite client: one request a second, a day's cache, Songbird named in the User-Agent
 * (https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting; src/about.ts).
 */
import type { SongInfoProvider } from '../../src/lib/core/ports.ts';
import { deezerTrackPath } from '../../src/lib/core/songs/preview.ts';
import { firstReleaseYear, songInfoRequest, trackFromDeezer, type SongInfo } from '../../src/lib/core/songs/song-info.ts';
import { openData } from './about.ts';
import { playableTrack } from './playable.ts';

const MB = 'https://musicbrainz.org/ws/2';

export class OpenSongInfo implements SongInfoProvider {
	constructor(
		private readonly track: (path: string) => Promise<unknown> = playableTrack,
		private readonly web: { json(url: string): Promise<unknown> } = openData
	) {}

	async info(song: Parameters<SongInfoProvider['info']>[0]): Promise<SongInfo> {
		const path = deezerTrackPath(song);
		if (!path) return {};
		// A track Deezer does not know answers 200 with an `error` object, which names no album.
		const found = trackFromDeezer(await this.track(path));
		const info: SongInfo = {};
		if (found.album) info.album = found.album;
		const isrc = found.isrc ?? song.isrc?.toUpperCase();
		const year = isrc ? firstReleaseYear(await this.web.json(`${MB}/isrc/${encodeURIComponent(isrc)}?fmt=json`), found.seconds) : null;
		if (year) info.year = year;
		return info;
	}
}

export const songInfo: SongInfoProvider = new OpenSongInfo();

/**
 * GET /api/song-info?id=…&isrc=…: `{ album?, year? }`. An album and a first release year do not
 * change, so a full answer is kept by the browser for a week. One with a part missing (a new
 * song MusicBrainz does not list yet, or a busy service) is kept ten minutes, as long as the
 * relay keeps a failed look-up, so a screen that asks again later gets a fresh answer.
 */
export async function songInfoResponse(url: URL, source: SongInfoProvider = songInfo): Promise<Response> {
	const song = songInfoRequest(url.searchParams);
	if (!song) return Response.json({}, { status: 404, headers: { 'cache-control': 'no-store' } });
	try {
		const info = await source.info(song);
		const full = info.album !== undefined && info.year !== undefined;
		return Response.json(info, { headers: { 'cache-control': `public, max-age=${full ? 604800 : 600}` } });
	} catch {
		return Response.json({}, { status: 502, headers: { 'cache-control': 'no-store' } });
	}
}
