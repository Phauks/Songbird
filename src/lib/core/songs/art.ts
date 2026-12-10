/**
 * Album art for songs the library kept. The library never keeps art or other Deezer fields
 * (Trevor's choice after Deezer's developer terms of 27 Oct 2026; see library.ts), so a saved song
 * comes back with no art. Screens then ask the relay's `/api/art`, which looks the track up on
 * Deezer and sends the screen to its cover (Trevor, 2026-12-05: "i saved a song to a playlist but
 * the saved song didn't have the album art cover"). Pure TypeScript.
 */
import type { Song } from './songs.ts';
import { deezerTrackPath } from './preview.ts';

/** Where the relay finds a song's album art. */
export const ART_PATH = '/api/art';

/** The address a screen shows for a song with no art of its own, or null when none can be found. */
export function artAddress(song: Pick<Song, 'id' | 'isrc'>): string | null {
	if (!deezerTrackPath(song)) return null;
	const query = new URLSearchParams({ id: song.id });
	if (song.isrc) query.set('isrc', song.isrc);
	return `${ART_PATH}?${query}`;
}

/**
 * The same look-up answered as JSON, `{ "art": address }`, for a screen that has to know the
 * picture before it shows it: a playlist's cover picks four different ones (playlists.ts,
 * differentCovers). An image the browser is sent to does not tell the page where it came from.
 */
export function artLookup(song: Pick<Song, 'id' | 'isrc'>): string | null {
	const address = artAddress(song);
	return address && `${address}&as=address`;
}

/** Whether a request to `/api/art` asks for the address as JSON. */
export function wantsArtAddress(search: URLSearchParams): boolean {
	return search.get('as') === 'address';
}

/** The picture in the relay's JSON answer, only from the image servers a song's art may use. */
export function artFromLookup(value: unknown): string | null {
	if (typeof value !== 'object' || value === null) return null;
	const art = (value as Record<string, unknown>).art;
	return isSongArtAddress(art) ? art : null;
}

/** The art a song shows: its own, or the relay's look-up. */
export function artFor(song: Pick<Song, 'id' | 'isrc' | 'art'>): string | null {
	return song.art ?? artAddress(song);
}

/**
 * The album cover in a Deezer track, only when it is an https address on Deezer's own image
 * servers (`*.dzcdn.net`), so the relay never sends a screen anywhere else.
 */
export function artFromDeezer(value: unknown): string | null {
	if (typeof value !== 'object' || value === null) return null;
	const album = (value as Record<string, unknown>).album;
	if (typeof album !== 'object' || album === null) return null;
	const cover = (album as Record<string, unknown>).cover_medium;
	if (typeof cover !== 'string' || !cover) return null;
	let url: URL;
	try {
		url = new URL(cover);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' || !(url.hostname === 'dzcdn.net' || url.hostname.endsWith('.dzcdn.net'))) return null;
	return url.href;
}

/**
 * The image servers a song's art may come from: Deezer's (`*.dzcdn.net`, and its API's own image
 * redirect), the Cover Art Archive (MusicBrainz songs, catalog.ts) and YouTube's thumbnails (a
 * pasted link, youtube-link.ts).
 */
const ART_HOSTS = ['dzcdn.net', 'api.deezer.com', 'coverartarchive.org', 'i.ytimg.com'];

/**
 * Whether a song may carry this art address. A song reaches the room in a message from a screen,
 * guests' included, and its art is then shown on every screen. So only the image servers the
 * catalogues use are taken: a guest cannot put a picture of their own choosing on the
 * Soundstage (guest photos need the host's approval, stage/photos.ts) or make every screen call
 * a server of theirs.
 */
export function isSongArtAddress(value: unknown): value is string {
	if (typeof value !== 'string' || value.length > 500) return false;
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
	return ART_HOSTS.some((host) => url.hostname === host || (host === 'dzcdn.net' && url.hostname.endsWith('.dzcdn.net')));
}
