/**
 * Catalogue helpers: turning a Deezer track or a MusicBrainz recording into a Song, and chaining
 * catalogues so one that fails hands over to the next. Search uses Deezer's public API, which
 * needs no key (Trevor, 2026-12-03: "skip spotify"; https://developers.deezer.com/api/search),
 * with MusicBrainz as the fallback (Trevor, 2026-12-03, after Deezer's terms of 27 Oct 2026
 * reserved API access to approved developers: https://developers.deezer.com/termsofuse).
 */
import { foldForSearch, matchesAllWords } from '../languages/text.ts';
import type { CatalogProvider } from '../ports.ts';
import type { Song } from './songs.ts';

/** Placeholder art colours, picked from the song id so a song always gets the same pair. */
const PALETTE: readonly [string, string][] = [
	['#ff4f9a', '#5b2bff'],
	['#ffb347', '#ff4f6d'],
	['#3ad1c6', '#2b5bff'],
	['#c86bff', '#ff6b9e'],
	['#ffd166', '#ef476f'],
	['#ff5e3a', '#7a1fff'],
	['#7bffb0', '#1f8fff'],
	['#9bb7ff', '#3d2bff']
];

export function colorsFor(id: string): [string, string] {
	let hash = 0;
	for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
	const [a, b] = PALETTE[hash % PALETTE.length];
	return [a, b];
}

/** Reads one track from Deezer's API; anything missing or odd gives null. */
export function songFromDeezer(value: unknown): Song | null {
	if (typeof value !== 'object' || value === null) return null;
	const track = value as Record<string, unknown>;
	const artist = track.artist as Record<string, unknown> | undefined;
	const album = track.album as Record<string, unknown> | undefined;
	if (
		(typeof track.id !== 'number' && typeof track.id !== 'string') ||
		typeof track.title !== 'string' ||
		!track.title ||
		typeof artist?.name !== 'string' ||
		typeof track.duration !== 'number' ||
		!(track.duration > 0 && track.duration < 3600)
	)
		return null;
	const id = `deezer:${track.id}`;
	const song: Song = {
		id,
		title: track.title.slice(0, 200),
		artist: artist.name.slice(0, 200),
		duration: track.duration,
		colors: colorsFor(id)
	};
	if (typeof track.isrc === 'string' && /^[A-Z0-9]{12}$/i.test(track.isrc)) song.isrc = track.isrc.toUpperCase();
	if (typeof album?.title === 'string') song.album = album.title;
	if (typeof album?.cover_medium === 'string' && album.cover_medium.startsWith('https://')) song.art = album.cover_medium;
	return song;
}

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** True for a MusicBrainz id (a UUID), so it is safe to put in an address. */
export function isMbid(value: unknown): value is string {
	return typeof value === 'string' && MBID.test(value);
}

/**
 * Turns what a guest typed into a MusicBrainz search. Lucene's special characters are escaped so
 * typing never breaks the query (https://musicbrainz.org/doc/MusicBrainz_API/Search#Recording).
 * The words are matched against the song title, more strongly when they are the whole title,
 * and against the artist, so "dancing queen abba" can find the song by that artist. The
 * weights are our own choice from trying searches on 2026-12-03.
 */
export function musicBrainzQuery(text: string): string {
	// Lower case, so a typed AND, OR or NOT is a word, not an operator.
	const words = text
		.toLowerCase()
		.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ')
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 12)
		.join(' ');
	if (!words) return '';
	return `(recording:"${words}"^6 OR recording:(${words})^2 OR artist:(${words}))`;
}

/** Reads one recording from MusicBrainz's API; anything missing or odd gives null. */
export function songFromMusicBrainz(value: unknown): Song | null {
	if (typeof value !== 'object' || value === null) return null;
	const recording = value as Record<string, unknown>;
	const credits = Array.isArray(recording['artist-credit']) ? (recording['artist-credit'] as unknown[]) : [];
	const artist = credits
		.map((credit) => {
			const part = credit as Record<string, unknown> | null;
			if (typeof part?.name !== 'string') return '';
			return part.name + (typeof part.joinphrase === 'string' ? part.joinphrase : '');
		})
		.join('')
		.trim();
	const length = recording.length;
	if (
		!isMbid(recording.id) ||
		typeof recording.title !== 'string' ||
		!recording.title ||
		!artist ||
		typeof length !== 'number' ||
		!(length >= 1000 && length < 3_600_000)
	)
		return null;
	const id = `musicbrainz:${recording.id}`;
	const song: Song = {
		id,
		title: recording.title.slice(0, 200),
		artist: artist.slice(0, 200),
		duration: Math.round(length / 1000),
		colors: colorsFor(id)
	};
	const isrcs = Array.isArray(recording.isrcs) ? recording.isrcs : [];
	const isrc = isrcs.find((code): code is string => typeof code === 'string' && /^[A-Z0-9]{12}$/i.test(code));
	if (isrc) song.isrc = isrc.toUpperCase();
	const release = officialRelease(recording.releases);
	if (release) {
		if (typeof release.title === 'string') song.album = release.title.slice(0, 200);
		const group = release['release-group'] as Record<string, unknown> | undefined;
		// Cover Art Archive serves the front cover of a release group at this address
		// (https://musicbrainz.org/doc/Cover_Art_Archive/API). Not every group has one; the
		// placeholder colours show when the image does not load.
		if (isMbid(group?.id)) song.art = `https://coverartarchive.org/release-group/${group.id}/front-250`;
	}
	return song;
}

/** The release to name as the album: an official one if there is one, else the first. */
function officialRelease(value: unknown): Record<string, unknown> | undefined {
	if (!Array.isArray(value)) return undefined;
	const releases = value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
	return releases.find((release) => release.status === 'Official') ?? releases[0];
}

/**
 * Orders search results so the well-known recording comes before covers with the same title.
 * MusicBrainz ranks by text match only: searching "rolling in the deep" on 2026-12-03 listed
 * five cover versions before Adele's. ListenBrainz listen counts fix that
 * (https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html): on the same search,
 * Adele's recording had about 4 million listens and the next cover under 7,000. Each tenfold
 * step in listens is worth 15 points of the 0 to 100 match score; that weight is our own choice.
 * Without counts (ListenBrainz down), MusicBrainz's own order stands.
 */
export function rankRecordings(values: readonly unknown[], listens: ReadonlyMap<string, number> = new Map()): Song[] {
	const scored = values.flatMap((value, index) => {
		const song = songFromMusicBrainz(value);
		if (!song) return [];
		const recording = value as Record<string, unknown>;
		const score = typeof recording.score === 'number' ? recording.score : 0;
		const count = Math.max(0, listens.get(recording.id as string) ?? 0);
		return [{ song, index, rank: score + 15 * Math.log10(1 + count) - (isLiveOrRemix(recording) ? 30 : 0) }];
	});
	scored.sort((a, b) => b.rank - a.rank || a.index - b.index);
	return dedupeSongs(scored.map((item) => item.song));
}

/**
 * True for a concert recording or a remix, judged by the recording's note ("live, 2022-09-04")
 * or its release's type (https://musicbrainz.org/doc/Release_Group/Type). Karaoke wants the
 * studio version, so these go lower; the 30-point step is our own choice.
 */
function isLiveOrRemix(recording: Record<string, unknown>): boolean {
	if (typeof recording.disambiguation === 'string' && /\b(live|remix|mix)\b/i.test(recording.disambiguation)) return true;
	const release = officialRelease(recording.releases);
	const group = release?.['release-group'] as Record<string, unknown> | undefined;
	const types = Array.isArray(group?.['secondary-types']) ? group['secondary-types'] : [];
	return types.some((type) => type === 'Live' || type === 'Remix' || type === 'DJ-mix');
}

/** Reads ListenBrainz's popularity answer into listens by recording id; odd entries are skipped. */
export function listenCounts(value: unknown): Map<string, number> {
	const counts = new Map<string, number>();
	if (!Array.isArray(value)) return counts;
	for (const item of value) {
		const entry = item as Record<string, unknown> | null;
		const count = entry?.total_listen_count;
		if (isMbid(entry?.recording_mbid) && typeof count === 'number' && Number.isFinite(count))
			counts.set(entry.recording_mbid, count);
	}
	return counts;
}

/**
 * A catalogue that asks each provider in order and uses the first one that answers. An empty
 * answer counts as an answer; only a failure (network down, service changed) moves on.
 */
export function firstWorking(providers: readonly CatalogProvider[]): CatalogProvider {
	async function attempt<T>(run: (provider: CatalogProvider) => Promise<T>): Promise<T> {
		let lastError: unknown = new Error('No catalogue available.');
		for (const provider of providers) {
			try {
				return await run(provider);
			} catch (error) {
				lastError = error;
			}
		}
		throw lastError;
	}
	return {
		id: providers.map((provider) => provider.id).join('+'),
		name: providers[0]?.name ?? 'Songs',
		search: (query) => attempt((provider) => provider.search(query)),
		get: (id) => attempt((provider) => provider.get(id))
	};
}

/** Keeps the first of songs with the same title and artist, so one recording is not listed three times. */
export function dedupeSongs(songs: readonly Song[]): Song[] {
	const seen = new Set<string>();
	return songs.filter((song) => {
		const key = `${song.artist}\u0000${song.title}`.toLowerCase();
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/** Deezer's popularity score for a track (`rank`), or 0 when it gives none (https://developers.deezer.com/api/track). */
function deezerRank(value: unknown): number {
	const rank = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).rank : undefined;
	return typeof rank === 'number' && Number.isFinite(rank) && rank > 0 ? rank : 0;
}

/**
 * Orders a Deezer search so the songs people most likely mean come first (Trevor, 2026-12-04:
 * "can we get access to the most popular songs to, to make ranking better"). Tiers: every typed
 * word in the title; then the artist's whole name typed; then every typed word in the title and
 * artist together; then the rest. Inside a tier Deezer's own order stays, which already weighs
 * popularity. Copies with the same title and artist keep only the one with the highest Deezer
 * `rank` (its popularity score), so an original beats a compilation copy, placed where Deezer
 * listed the first copy.
 *
 * `rank` alone is not used for order: it leans toward what is popular in France, where Deezer
 * is based. Searching "adele" on 2026-12-04, Adèle Castillon's "Sdk" scored 997,215 against
 * 755,366 for Adele's "Set Fire to the Rain". The tiers are our own choice, tried on "dancing
 * queen", "dancing queen abba", "bohemian", "shallow" and "adele" that day.
 */
export function rankDeezerSearch(query: string, tracks: readonly unknown[]): Song[] {
	const best = new Map<string, { song: Song; rank: number; order: number }>();
	tracks.forEach((track, order) => {
		const song = songFromDeezer(track);
		if (!song) return;
		const rank = deezerRank(track);
		const key = `${song.artist}\u0000${song.title}`.toLowerCase();
		const seen = best.get(key);
		if (!seen) best.set(key, { song, rank, order });
		else if (rank > seen.rank) best.set(key, { song, rank, order: seen.order });
	});
	const typed = foldForSearch(query);
	const tier = (song: Song) =>
		matchesAllWords(song.title, query) ? 0 : foldForSearch(song.artist) === typed ? 1 : matchesAllWords(`${song.title} ${song.artist}`, query) ? 2 : 3;
	return [...best.values()]
		.map((item) => ({ ...item, tier: tier(item.song) }))
		.sort((a, b) => a.tier - b.tier || a.order - b.order)
		.map((item) => item.song);
}
