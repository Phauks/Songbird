/**
 * Song charts by country, and how often a song has been listened to (approved "Charts and listen
 * counts" mockup, Trevor 2026-12-04: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-charts).
 *
 * Charts: Deezer's own "Deezer Charts" account (user 637006841) keeps a top 100 playlist for each
 * of these countries and one for the world, read with Deezer's public API, which needs no key
 * (https://developers.deezer.com/api/playlist; list read 2026-12-04). They are Deezer songs, so
 * preview, + and the song menu work as in search. Billboard has no public API, and Last.fm's API
 * needs a paid Pro account since 2026-12-01, so neither is used (thread research, 2026-12-04).
 *
 * Listen counts: ListenBrainz's popularity API, free with no key and CC0 data
 * (https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html). It counts only
 * ListenBrainz users, so the page says so. A song is matched to MusicBrainz recordings by its
 * ISRC (https://musicbrainz.org/doc/MusicBrainz_API#isrc), or else by exact title and artist.
 * Pure TypeScript.
 */
import { dedupeSongs, isMbid, songFromDeezer } from './catalog.ts';
import type { Song } from './songs.ts';
import { foldForSearch } from '../languages/text.ts';

/** Deezer chart playlists by ISO 3166 region code; `world` is Top Worldwide. */
export const CHART_PLAYLISTS: Readonly<Record<string, number>> = {
	world: 3155776842,
	AE: 1362491345,
	AR: 1279119721,
	AT: 1313615765,
	AU: 1313616925,
	BE: 1266968331,
	BG: 1362494565,
	BO: 1362495515,
	BR: 1111141961,
	CA: 1652248171,
	CH: 1313617925,
	CI: 1362497945,
	CL: 1279119121,
	CO: 1116188451,
	CR: 1313618455,
	CZ: 1266969571,
	DE: 1111143121,
	DK: 1313618905,
	DZ: 1362501015,
	EC: 1362501235,
	EE: 1221037201,
	EG: 1362501615,
	ES: 1116190041,
	FI: 1221034071,
	FR: 1109890291,
	GB: 1111142221,
	GT: 1279118671,
	HN: 1116190301,
	HR: 1266971131,
	HU: 1362506695,
	ID: 1116188761,
	IE: 1313619455,
	IL: 1362507345,
	IT: 1116187241,
	JM: 1362508575,
	JO: 1362508765,
	JP: 1362508955,
	KE: 1362509215,
	KR: 1362510315,
	LB: 1362511155,
	LT: 1221037371,
	LV: 1221037511,
	MA: 1362512715,
	MX: 1111142361,
	MY: 1362515675,
	NG: 1362516565,
	NL: 1266971851,
	NO: 1313619885,
	PE: 1362518525,
	PH: 1362518895,
	PL: 1266972311,
	PT: 1362519755,
	PY: 1362520135,
	RO: 1279117071,
	RS: 1266972981,
	SA: 1362521285,
	SE: 1313620305,
	SG: 1313620765,
	SI: 1362522355,
	SK: 1266973701,
	SN: 1362523075,
	SV: 1362523615,
	TH: 1362524475,
	TN: 1362525375,
	TR: 1116189071,
	UA: 1362526495,
	US: 1313621735,
	VE: 1362527605,
	ZA: 1362528775
};

export type ChartId = string;

/** Every chart, the world first, then the countries by code. */
export const CHARTS: readonly ChartId[] = ['world', ...Object.keys(CHART_PLAYLISTS).filter((id) => id !== 'world')];

/** True for a chart Songbird has. */
export function isChart(id: unknown): id is ChartId {
	return typeof id === 'string' && Object.hasOwn(CHART_PLAYLISTS, id);
}

/**
 * The chart a device starts on: its own region from its language tag (en-US gives US) when there
 * is a chart for it, else the world. Our own choice; each device can pick another.
 */
export function chartForLanguage(tag: string | undefined): ChartId {
	if (!tag) return 'world';
	let region: string | undefined;
	try {
		region = new Intl.Locale(tag).maximize().region;
	} catch {
		region = undefined;
	}
	return region && isChart(region) ? region : 'world';
}

export interface Chart {
	id: ChartId;
	songs: Song[];
}

/** Reads a Deezer playlist's `/tracks` answer into the chart's songs, in order. */
export function chartFromDeezer(id: ChartId, value: unknown): Chart {
	const data = (value as { data?: unknown } | null)?.data;
	const songs = Array.isArray(data) ? data.map(songFromDeezer).filter((song): song is Song => song !== null) : [];
	return { id, songs: dedupeSongs(songs) };
}

/** A song's place in a chart, counted from 1, or null when it is not there. */
export function chartPlace(chart: Chart | null | undefined, song: Pick<Song, 'id' | 'isrc' | 'title' | 'artist'>): number | null {
	if (!chart) return null;
	const key = `${foldForSearch(song.artist)}\u0000${foldForSearch(song.title)}`;
	const index = chart.songs.findIndex(
		(other) => other.id === song.id || (!!song.isrc && other.isrc === song.isrc) || `${foldForSearch(other.artist)}\u0000${foldForSearch(other.title)}` === key
	);
	return index < 0 ? null : index + 1;
}

export interface Listens {
	/** Times the song was listened to by ListenBrainz users. */
	listens: number;
	/** ListenBrainz users who listened to it. */
	listeners: number;
}

/** Recording ids from MusicBrainz's `/isrc/<isrc>` answer. */
export function recordingsFromIsrc(value: unknown): string[] {
	const recordings = (value as { recordings?: unknown } | null)?.recordings;
	if (!Array.isArray(recordings)) return [];
	return recordings.map((item) => (item as { id?: unknown } | null)?.id).filter(isMbid).slice(0, 20);
}

/**
 * Recording ids from a MusicBrainz recording search whose title and credited artist match the
 * song's, ignoring case and accents; a search hit on other words is not the same song.
 */
export function recordingsFromSearch(value: unknown, title: string, artist: string): string[] {
	const recordings = (value as { recordings?: unknown } | null)?.recordings;
	if (!Array.isArray(recordings)) return [];
	const wantTitle = foldForSearch(title);
	const wantArtist = foldForSearch(artist);
	return recordings
		.filter((item) => {
			const recording = item as { title?: unknown; 'artist-credit'?: unknown } | null;
			if (typeof recording?.title !== 'string' || foldForSearch(recording.title) !== wantTitle) return false;
			const credit = Array.isArray(recording['artist-credit']) ? recording['artist-credit'] : [];
			const names = credit.map((part) => `${(part as { name?: unknown })?.name ?? ''}${(part as { joinphrase?: unknown })?.joinphrase ?? ''}`).join('');
			return foldForSearch(names) === wantArtist;
		})
		.map((item) => (item as { id?: unknown }).id)
		.filter(isMbid)
		.slice(0, 25);
}

/**
 * The counts for a song from ListenBrainz's `/popularity/recording` answer. One song can have
 * several MusicBrainz recordings (a single and an album copy share an ISRC); ListenBrainz files
 * most listens under one of them, so the one with the most listens stands for the song. Adding
 * them up would count a listener twice. Null when none has counts.
 */
export function listensFromPopularity(value: unknown): Listens | null {
	if (!Array.isArray(value)) return null;
	let best: Listens | null = null;
	for (const item of value) {
		const entry = item as { total_listen_count?: unknown; total_user_count?: unknown } | null;
		const listens = entry?.total_listen_count;
		const listeners = entry?.total_user_count;
		if (typeof listens !== 'number' || !Number.isFinite(listens) || listens <= 0) continue;
		if (best && best.listens >= listens) continue;
		best = { listens: Math.round(listens), listeners: typeof listeners === 'number' && Number.isFinite(listeners) ? Math.max(0, Math.round(listeners)) : 0 };
	}
	return best;
}
