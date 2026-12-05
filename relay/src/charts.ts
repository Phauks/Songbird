/**
 * Charts and listen counts for the relay (src/lib/core/songs/charts.ts):
 *
 *   GET /api/browse/chart?id=US        a country's chart (or `world`) from Deezer, kept an hour
 *   GET /api/browse/listens?isrc=…&title=…&artist=…
 *                                      a song's ListenBrainz listen counts, kept a day
 *
 * Deezer needs no key (https://developers.deezer.com/api/playlist). MusicBrainz asks for about one
 * request a second and a User-Agent naming the app (PoliteFetch); ListenBrainz's popularity
 * lookup is a POST with the recording ids
 * (https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html).
 */
import type { ListenStats, SongCharts } from '../../src/lib/core/ports.ts';
import {
	CHART_PLAYLISTS,
	chartFromDeezer,
	isChart,
	listensFromPopularity,
	recordingsFromIsrc,
	recordingsFromSearch,
	type Chart,
	type ChartId,
	type Listens
} from '../../src/lib/core/songs/charts.ts';
import { withPlayableTracks } from './playable.ts';
import { PoliteFetch } from './suggest-sources.ts';

export class DeezerCharts implements SongCharts {
	async chart(id: ChartId): Promise<Chart | null> {
		if (!isChart(id)) return null;
		const response = await fetch(`https://api.deezer.com/playlist/${CHART_PLAYLISTS[id]}/tracks?limit=100`, { signal: AbortSignal.timeout(6000) });
		if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
		return chartFromDeezer(id, await withPlayableTracks(await response.json()));
	}
}

const MB = 'https://musicbrainz.org/ws/2';
const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

export class ListenBrainzStats implements ListenStats {
	constructor(private readonly web = new PoliteFetch('https://github.com/Phauks/Songbird')) {}

	async find(song: { isrc?: string; title: string; artist: string }): Promise<Listens | null> {
		let ids: string[] = [];
		const isrc = song.isrc?.toUpperCase();
		if (isrc && ISRC.test(isrc)) ids = recordingsFromIsrc(await this.web.json(`${MB}/isrc/${isrc}?fmt=json`));
		if (!ids.length && song.title && song.artist) {
			const query = encodeURIComponent(`recording:"${song.title.replace(/["\\]/g, ' ')}" AND artist:"${song.artist.replace(/["\\]/g, ' ')}"`);
			ids = recordingsFromSearch(await this.web.json(`${MB}/recording?fmt=json&limit=25&query=${query}`), song.title, song.artist);
		}
		if (!ids.length) return null;
		const response = await fetch('https://api.listenbrainz.org/1/popularity/recording', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'User-Agent': this.web.agent },
			body: JSON.stringify({ recording_mbids: ids }),
			signal: AbortSignal.timeout(6000)
		});
		if (!response.ok) throw new Error(`ListenBrainz answered ${response.status}`);
		return listensFromPopularity(await response.json());
	}
}

export const charts: SongCharts = new DeezerCharts();
export const listens: ListenStats = new ListenBrainzStats();

/** A chart; kept an hour, since the playlists change about daily (our own choice). */
export async function chartResponse(url: URL, source: SongCharts = charts): Promise<Response> {
	try {
		const chart = await source.chart((url.searchParams.get('id') ?? '').slice(0, 8));
		if (!chart) return Response.json({ error: 'not-found' }, { status: 404, headers: { 'cache-control': 'max-age=3600' } });
		return Response.json(chart, { headers: { 'cache-control': 'max-age=3600' } });
	} catch {
		return Response.json({ error: 'catalog-down' }, { status: 502, headers: { 'cache-control': 'no-store' } });
	}
}

/** A song's listen counts; kept a day. `{ listens: null }` when ListenBrainz has none. */
export async function listensResponse(url: URL, source: ListenStats = listens): Promise<Response> {
	const song = {
		isrc: (url.searchParams.get('isrc') ?? '').slice(0, 20) || undefined,
		title: (url.searchParams.get('title') ?? '').slice(0, 200),
		artist: (url.searchParams.get('artist') ?? '').slice(0, 200)
	};
	try {
		return Response.json({ listens: await source.find(song) }, { headers: { 'cache-control': 'max-age=86400' } });
	} catch {
		return Response.json({ error: 'listens-down' }, { status: 502, headers: { 'cache-control': 'no-store' } });
	}
}
