/**
 * Songs suggested for a playlist (src/lib/core/songs/playlist-picks.ts). For each artist the
 * playlist holds most: Deezer's top songs by that artist, and by the artists ListenBrainz calls
 * similar (artist-links.ts). No key is needed for either.
 *
 *   GET /api/browse/like?artist=…&artist=…   one list of songs an artist, in the order asked
 *
 * Deezer's public API: https://developers.deezer.com/api/artist/top.
 */
import type { ArtistLinks, SongsLike } from '../../src/lib/core/ports.ts';
import { deezerArtistNumber } from '../../src/lib/core/songs/browse.ts';
import { songFromDeezer } from '../../src/lib/core/songs/catalog.ts';
import { cleanSeeds, mixSeedSongs } from '../../src/lib/core/songs/playlist-picks.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { artistLinks, deezerArtist } from './artist-links.ts';

/** Songs taken from the seed artist. */
const OWN_SONGS = 4;
/** Similar artists asked about for each seed, and songs taken from each. */
const LIKE_ARTISTS = 3;
const LIKE_SONGS = 2;

async function topSongs(artistId: string, limit: number): Promise<Song[]> {
	const number = deezerArtistNumber(artistId);
	if (!number) return [];
	const response = await fetch(`https://api.deezer.com/artist/${number}/top?limit=${limit}`, { signal: AbortSignal.timeout(6000) });
	if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
	const answer = (await response.json()) as { data?: unknown; error?: unknown };
	// Deezer answers a quota or other error as an object with HTTP 200.
	if (answer.error || !Array.isArray(answer.data)) throw new Error('Deezer answered an error');
	return answer.data.flatMap((track) => songFromDeezer(track) ?? []);
}

export class DeezerSongsLike implements SongsLike {
	constructor(
		private readonly links: ArtistLinks = artistLinks,
		private readonly find: (name: string) => Promise<{ id: string; name: string } | null> = deezerArtist,
		private readonly top: (artistId: string, limit: number) => Promise<Song[]> = topSongs
	) {}

	/** One artist after another, so a playlist does not send Deezer a burst of requests. */
	async like(artists: readonly string[]): Promise<Song[][]> {
		const out: Song[][] = [];
		for (const name of artists) out.push(await this.#seed(name).catch(() => []));
		return out;
	}

	async #seed(name: string): Promise<Song[]> {
		const artist = await this.find(name);
		if (!artist) return [];
		const [own, similar] = await Promise.all([this.top(artist.id, OWN_SONGS).catch(() => []), this.links.similar(artist.id, artist.name, LIKE_ARTISTS).catch(() => [])]);
		const others = await Promise.all(similar.map((other) => this.top(other.id, LIKE_SONGS).catch(() => [])));
		return mixSeedSongs(own, others);
	}
}

export const songsLike: SongsLike = new DeezerSongsLike();

/** Kept a day by the screen: an artist's top songs and similar artists change slowly. */
export async function playlistPicksResponse(url: URL, source: SongsLike = songsLike): Promise<Response> {
	const artists = cleanSeeds(url.searchParams.getAll('artist'));
	if (!artists.length) return Response.json({ error: 'bad-request' }, { status: 400 });
	const groups = await source.like(artists);
	// Nothing found for any artist is more likely an outside service down than a true answer: not kept.
	const found = groups.some((group) => group.length > 0);
	return Response.json({ groups }, { headers: { 'cache-control': found ? 'max-age=86400' : 'no-store' } });
}
