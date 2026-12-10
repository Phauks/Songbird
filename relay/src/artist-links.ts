/**
 * Other artists from an artist's page (src/lib/core/songs/artist-links.ts): ListenBrainz's similar
 * artists, and the artists MusicBrainz users tagged with a genre, most listened first on
 * ListenBrainz. Each name is found in Deezer's artist search (no key), so a tap opens the same
 * artist page as search. The open data services go through the shared polite client (about.ts).
 *
 *   GET /api/browse/similar?id=deezer-artist:…&name=…
 *   GET /api/browse/tag?name=…
 */
import type { ArtistLinks } from '../../src/lib/core/ports.ts';
import { deezerArtistNumber, type ArtistRef } from '../../src/lib/core/songs/browse.ts';
import { artistStrip, deezerArtistNamed, genreName, GENRE_SHOWN, mostListened, SIMILAR_SHOWN, taggedArtists } from '../../src/lib/core/songs/artist-links.ts';
import { listenBrainzSimilar } from '../../src/lib/core/suggest/sources.ts';
import { artistMbid, openData } from './about.ts';
import type { PoliteFetch } from './suggest-sources.ts';

/** The similarity data ListenBrainz's own LB Radio uses, as in suggest-sources.ts. */
const SIMILAR_ALGORITHM = 'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30';
/** Tagged artists asked about, before ordering by listens (MusicBrainz's largest page). */
const TAGGED_ASKED = 100;

export async function deezerArtist(name: string): Promise<ArtistRef | null> {
	try {
		const response = await fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=5`, { signal: AbortSignal.timeout(6000) });
		return response.ok ? deezerArtistNamed(await response.json(), name) : null;
	} catch {
		return null;
	}
}

export class OpenArtistLinks implements ArtistLinks {
	constructor(private readonly web: PoliteFetch = openData) {}

	async similar(id: string, name: string, limit = SIMILAR_SHOWN): Promise<ArtistRef[]> {
		const mbid = await artistMbid(this.web, id, name);
		if (!mbid) return [];
		const data = await this.web.json(`https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids=${mbid}&algorithm=${SIMILAR_ALGORITHM}`);
		// A failed answer is not "none": the page asks again next time instead of keeping an empty row.
		if (data === null) throw new Error('ListenBrainz did not answer');
		// A few more than shown are asked about, since some names are not in Deezer.
		const names = listenBrainzSimilar(data, limit + 4).map((artist) => artist.name);
		return artistStrip(await Promise.all(names.map(deezerArtist)), id).slice(0, limit);
	}

	async genre(name: string): Promise<ArtistRef[]> {
		const search = await this.web.json(`https://musicbrainz.org/ws/2/artist?fmt=json&limit=${TAGGED_ASKED}&query=${encodeURIComponent(`tag:"${name}"`)}`);
		if (search === null) throw new Error('MusicBrainz did not answer');
		const tagged = taggedArtists(search);
		if (!tagged.length) return [];
		const response = await fetch('https://api.listenbrainz.org/1/popularity/artist', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'User-Agent': this.web.agent },
			body: JSON.stringify({ artist_mbids: tagged.map((artist) => artist.mbid) }),
			signal: AbortSignal.timeout(6000)
		});
		if (!response.ok) throw new Error(`ListenBrainz answered ${response.status}`);
		const top = mostListened(tagged, await response.json(), undefined, GENRE_SHOWN);
		return artistStrip(await Promise.all(top.map((artist) => deezerArtist(artist.name))));
	}
}

export const artistLinks: ArtistLinks = new OpenArtistLinks();

/** Similar artists or a genre's artists; kept a day, since they change slowly. */
export async function artistLinksResponse(url: URL, source: ArtistLinks = artistLinks): Promise<Response> {
	try {
		if (url.pathname === '/api/browse/similar') {
			const id = (url.searchParams.get('id') ?? '').slice(0, 64);
			const name = (url.searchParams.get('name') ?? '').trim().slice(0, 200);
			if (!deezerArtistNumber(id) || !name) return Response.json({ error: 'bad-request' }, { status: 400 });
			return Response.json({ artists: await source.similar(id, name) }, { headers: { 'cache-control': 'max-age=86400' } });
		}
		const name = genreName(url.searchParams.get('name'));
		if (!name) return Response.json({ error: 'bad-request' }, { status: 400 });
		return Response.json({ name, artists: await source.genre(name) }, { headers: { 'cache-control': 'max-age=86400' } });
	} catch {
		return Response.json({ error: 'links-down' }, { status: 502, headers: { 'cache-control': 'no-store' } });
	}
}
