/**
 * Reading what the outside sources for suggestions answer (adapters in relay/src/suggest-sources.ts).
 * Kept here so every rule is tested without the network. Pure TypeScript.
 *
 * Sources, checked 2026-12-03:
 * - MusicBrainz artist search, for an artist's MBID (https://musicbrainz.org/doc/MusicBrainz_API/Search).
 * - ListenBrainz similar artists (https://labs.api.listenbrainz.org/similar-artists), an artist's
 *   top recordings (https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html) and
 *   sitewide top recordings (https://listenbrainz.readthedocs.io/en/latest/users/api/statistics.html),
 *   read 100 at a time with `offset`; the list answered nothing from offset 1,000 on (our own
 *   check, 2026-12-10).
 *   No token needed for these; LB Radio now needs one, so it is not used.
 * - Wikidata voice type, P412, found by MusicBrainz artist ID, P434
 *   (https://www.wikidata.org/wiki/Property:P412, https://query.wikidata.org/).
 * Last.fm is not used: Trevor has no key, and its API needs a paid one (Trevor, 2026-12-05).
 */
import type { SongRef } from '../ports.ts';
import { foldForSearch } from '../languages/text.ts';
import { VOICE_TYPE_RANGES, type VoiceType } from './song-profile.ts';

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function list(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
}

function text(value: unknown, max = 300): string | null {
	return typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null;
}

/** The MBID of the artist whose name matches (folded), from a MusicBrainz artist search. */
export function artistMbid(data: unknown, name: string): string | null {
	const want = foldForSearch(name);
	for (const a of list((data as { artists?: unknown } | null)?.artists)) {
		const id = text(a.id);
		const found = text(a.name);
		if (id && MBID.test(id) && found && foldForSearch(found) === want) return id;
	}
	return null;
}

/** Similar artists from the ListenBrainz labs API, scores scaled so the best is 1. */
export function listenBrainzSimilar(data: unknown, limit: number): { name: string; score: number }[] {
	const rows = list(data)
		.map((r) => ({ name: text(r.name), score: typeof r.score === 'number' ? r.score : 0 }))
		.filter((r): r is { name: string; score: number } => !!r.name && r.score > 0);
	const top = Math.max(1, ...rows.map((r) => r.score));
	return rows.slice(0, limit).map((r) => ({ name: r.name, score: Math.round((r.score / top) * 100) / 100 }));
}

/** An artist's top recordings from ListenBrainz popularity, most played first. */
export function listenBrainzTop(data: unknown, limit: number): SongRef[] {
	return list(data)
		.map((r) => ({
			title: text(r.recording_name),
			artist: text(r.artist_name),
			listeners: typeof r.total_user_count === 'number' ? r.total_user_count : undefined
		}))
		.flatMap((r): SongRef[] => (r.title && r.artist ? [{ title: r.title, artist: r.artist, listeners: r.listeners }] : []))
		.slice(0, limit);
}

/**
 * Sitewide top recordings from ListenBrainz statistics, at most `perArtist` songs by one artist so
 * one band's new album does not fill the list.
 */
export function listenBrainzSitewide(data: unknown, limit: number, perArtist = 2): SongRef[] {
	const recordings = (data as { payload?: { recordings?: unknown } } | null)?.payload?.recordings;
	const seen = new Set<string>();
	const byArtist = new Map<string, number>();
	const out: SongRef[] = [];
	for (const r of list(recordings)) {
		const title = text(r.track_name);
		const artist = text(r.artist_name);
		if (!title || !artist) continue;
		const key = foldForSearch(`${artist} ${title}`);
		const folded = foldForSearch(artist);
		if (seen.has(key) || (byArtist.get(folded) ?? 0) >= perArtist) continue;
		seen.add(key);
		byArtist.set(folded, (byArtist.get(folded) ?? 0) + 1);
		out.push({ title, artist, listeners: typeof r.listen_count === 'number' ? r.listen_count : undefined });
		if (out.length >= limit) break;
	}
	return out;
}

/** How many recordings a ListenBrainz sitewide answer holds, before any are left out; null when it is no answer. */
export function listenBrainzSitewideCount(data: unknown): number | null {
	const recordings = (data as { payload?: { recordings?: unknown } } | null)?.payload?.recordings;
	return Array.isArray(recordings) ? recordings.length : null;
}

/** Wikidata's English labels for voice types, mapped to ours. Labels Wikidata uses (checked 2026-12-03). */
const VOICE_LABELS: Record<string, VoiceType> = {
	soprano: 'soprano',
	'mezzo-soprano': 'mezzo-soprano',
	alto: 'contralto',
	contralto: 'contralto',
	countertenor: 'countertenor',
	tenor: 'tenor',
	baritone: 'baritone',
	'bass-baritone': 'baritone',
	bass: 'bass'
};

/**
 * The voice type from a Wikidata SPARQL answer (labels of P412). With several, the one in the
 * middle is taken, since a singer listed as tenor and baritone sings between them.
 */
export function wikidataVoiceType(data: unknown): VoiceType | null {
	const bindings = (data as { results?: { bindings?: unknown } } | null)?.results?.bindings;
	const types = list(bindings)
		.map((b) => text((b.label as { value?: unknown } | undefined)?.value))
		.map((label) => (label ? VOICE_LABELS[label.toLowerCase()] : undefined))
		.filter((t): t is VoiceType => !!t);
	if (types.length === 0) return null;
	const middle = (t: VoiceType) => (VOICE_TYPE_RANGES[t][0] + VOICE_TYPE_RANGES[t][1]) / 2;
	const sorted = [...new Set(types)].sort((a, b) => middle(a) - middle(b));
	return sorted[Math.floor((sorted.length - 1) / 2)];
}

/** The SPARQL query for an artist's voice types by MusicBrainz ID. */
export function voiceTypeQuery(mbid: string): string {
	if (!MBID.test(mbid)) throw new Error('Not a MusicBrainz ID');
	return `SELECT ?label WHERE { ?a wdt:P434 "${mbid}"; wdt:P412 ?t. ?t rdfs:label ?label. FILTER(LANG(?label) = "en") }`;
}

