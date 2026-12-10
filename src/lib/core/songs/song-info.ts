/**
 * A queued song's album and the year the song first came out, for the host's queue (Trevor,
 * 2026-12-10: "I would prefer if it also said the album and what year it came out as well").
 * A song in the room carries neither (room/protocol.ts parseSong), so a screen asks the relay's
 * `/api/song-info`, as it does for art (art.ts). Pure TypeScript.
 *
 * - The album is the one the catalogue lists for the track, so it matches the cover shown.
 * - The year is the song's first release, from MusicBrainz by ISRC. Deezer's own dates are the
 *   date of the edition it lists, not of the song: on 2026-12-10 `api.deezer.com/track/884025`
 *   (ABBA, Dancing Queen, on the album ABBA Gold) gave `release_date` 2008-06-02, where
 *   `musicbrainz.org/ws/2/isrc/SEAYD7601020` gave a first release of 1976-08-15. A year that is
 *   not known is left out rather than guessed (our own call: a wrong year is worse than none).
 */
import { parseMbRecordings } from './facts.ts';
import { deezerTrackPath, previewRequest } from './preview.ts';
import type { Song } from './songs.ts';

/** Where the relay answers with a song's album and year. */
export const SONG_INFO_PATH = '/api/song-info';

export interface SongInfo {
	album?: string;
	/** The year the song first came out. */
	year?: number;
}

/** The address a screen asks for a song's album and year, or null when they cannot be looked up. */
export function songInfoAddress(song: Pick<Song, 'id' | 'isrc'>): string | null {
	if (!deezerTrackPath(song)) return null;
	const query = new URLSearchParams({ id: song.id });
	if (song.isrc) query.set('isrc', song.isrc);
	return `${SONG_INFO_PATH}?${query}`;
}

/** Reads the song a screen asked about from `/api/song-info?id=…&isrc=…`; anything odd gives null. */
export const songInfoRequest = previewRequest;

const ISRC = /^[A-Z0-9]{12}$/i;
const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null);
const validYear = (year: unknown): year is number => typeof year === 'number' && Number.isInteger(year) && year > 1800 && year < 3000;

/** What a Deezer track says that the look-up needs: its album, its ISRC and its length in seconds. */
export function trackFromDeezer(value: unknown): { album?: string; isrc?: string; seconds?: number } {
	const track = record(value);
	if (!track) return {};
	const out: { album?: string; isrc?: string; seconds?: number } = {};
	const album = record(track.album)?.title;
	if (typeof album === 'string' && album.trim()) out.album = album.trim().slice(0, 200);
	if (typeof track.isrc === 'string' && ISRC.test(track.isrc)) out.isrc = track.isrc.toUpperCase();
	if (typeof track.duration === 'number' && track.duration > 0 && track.duration < 3600) out.seconds = track.duration;
	return out;
}

/** How far a MusicBrainz recording's length may be from the catalogue's, in seconds (as pickRecording in facts.ts). */
const LENGTH_TOLERANCE = 10;

/**
 * The year a song first came out, from MusicBrainz's answer for its ISRC
 * (`/ws/2/isrc/<ISRC>?fmt=json`, https://musicbrainz.org/doc/MusicBrainz_API). One ISRC often
 * lists the recording more than once, the first release beside later compilations, so the
 * earliest `first-release-date` is taken. A recording whose length is known and is not within
 * ten seconds of the song's is a different cut wrongly filed under the ISRC, and is left out.
 */
export function firstReleaseYear(found: unknown, seconds?: number): number | null {
	const years = parseMbRecordings(found)
		.filter((item) => seconds === undefined || typeof item.length !== 'number' || Math.abs(item.length / 1000 - seconds) <= LENGTH_TOLERANCE)
		.map((item) => Number(/^(\d{4})/.exec(item['first-release-date'] ?? '')?.[1]))
		.filter(validYear);
	return years.length ? Math.min(...years) : null;
}

/** Reads the relay's answer on a screen; anything odd is dropped. */
export function parseSongInfo(value: unknown): SongInfo {
	const info = record(value);
	const out: SongInfo = {};
	if (typeof info?.album === 'string' && info.album && info.album.length <= 200) out.album = info.album;
	if (validYear(info?.year)) out.year = info.year;
	return out;
}

/** How long a screen waits before it asks again about a song whose answer had a part missing: as long as the relay keeps a failed look-up (PoliteFetch). */
export const SONG_INFO_RETRY_MS = 10 * 60_000;
/** How many times a screen asks about one song (our own pick: a song MusicBrainz does not list never gets a year). */
export const SONG_INFO_TRIES = 3;

/**
 * Should a screen ask the relay about a song now? Once for a song never asked about. A song
 * whose answer lacked the album or the year is asked about again after ten minutes, three times
 * in all: MusicBrainz sometimes answers that it is busy (seen 2026-12-10), and the year then
 * comes on a later try.
 */
export function shouldAskSongInfo(last: { tries: number; at: number; full: boolean } | undefined, now: number): boolean {
	if (!last) return true;
	return !last.full && last.tries < SONG_INFO_TRIES && now - last.at >= SONG_INFO_RETRY_MS;
}
