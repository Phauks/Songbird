/**
 * About an artist or album, for their pages (Trevor, 2026-12-04: "We should find a good public
 * source of info to populate the artist and album pages"). The same open sources as song facts
 * (docs/facts.md):
 *
 * - MusicBrainz (core data CC0, https://musicbrainz.org/doc/About/Data_License) finds the artist
 *   or album from its Deezer address, since editors link Deezer pages there (checked for ABBA,
 *   deezer.com/artist/180, on 2026-12-04), and gives start and end years, country and genres.
 * - Its Wikidata link (CC0) names the English Wikipedia article.
 * - Wikipedia's page summary (text CC BY-SA 4.0, so the page credits and links it) gives the
 *   opening paragraph and a picture
 *   (https://en.wikipedia.org/api/rest_v1/#/Page%20content/get_page_summary__title_).
 *
 * Codes and values only; the screens word them (docs/languages.md). Pure TypeScript.
 */
import { foldForSearch } from '../languages/text.ts';
import { wikidataFrom, type MbRelation } from './facts.ts';

export type AboutFactKind = 'formed' | 'born' | 'ended' | 'died' | 'country' | 'genres' | 'released';

export interface AboutFact {
	kind: AboutFactKind;
	/** A year ("1972"), an ISO 3166 country code ("SE"), or genre names joined with ", ". */
	value: string;
}

export interface About {
	/** Wikipedia's opening paragraph. */
	summary?: string;
	/** Picture from Wikipedia (https, on a wikimedia.org server). */
	image?: string;
	/** The Wikipedia article, credited under the summary. */
	sourceUrl?: string;
	facts: AboutFact[];
	/** The MusicBrainz page, for "More on MusicBrainz". */
	musicbrainzUrl?: string;
}

/** What MusicBrainz says, before Wikipedia. */
export interface AboutFromMusicBrainz {
	facts: AboutFact[];
	/** The Wikidata item, such as "Q18233". */
	wikidata?: string;
	musicbrainzUrl: string;
}

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_SUMMARY = 900;
const MAX_GENRES = 3;

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function year(value: unknown): string | null {
	const match = typeof value === 'string' ? /^(\d{4})/.exec(value) : null;
	return match ? match[1] : null;
}

/** The Deezer page MusicBrainz editors link, for a browse id. */
export function deezerPageFor(id: string): string | null {
	const match = /^deezer-(artist|album):(\d{1,20})$/.exec(id);
	return match ? `https://www.deezer.com/${match[1]}/${match[2]}` : null;
}

/**
 * The artist or release a MusicBrainz URL lookup links to (`/ws/2/url?resource=…&inc=artist-rels`
 * or `release-rels`). Null when none is linked, or when it links more than one, which would be a
 * guess.
 */
export function mbidFromUrlLookup(value: unknown, kind: 'artist' | 'release'): string | null {
	const relations = record(value)?.relations;
	if (!Array.isArray(relations)) return null;
	const ids = new Set<string>();
	for (const relation of relations) {
		const id = record(record(relation)?.[kind])?.id;
		if (typeof id === 'string' && MBID.test(id)) ids.add(id);
	}
	return ids.size === 1 ? [...ids][0] : null;
}

/** The release group of a MusicBrainz release (`/ws/2/release/<id>?inc=release-groups`). */
export function releaseGroupOf(value: unknown): string | null {
	const id = record(record(value)?.['release-group'])?.id;
	return typeof id === 'string' && MBID.test(id) ? id : null;
}

/**
 * The release group whose title and artist match exactly, from a MusicBrainz release-group
 * search: the fallback when no Deezer link is recorded.
 */
export function releaseGroupFromSearch(value: unknown, title: string, artist: string): string | null {
	const groups = record(value)?.['release-groups'];
	if (!Array.isArray(groups)) return null;
	for (const group of groups) {
		const g = record(group);
		const credit = Array.isArray(g?.['artist-credit']) ? record(record(g['artist-credit'][0])?.artist)?.name : null;
		if (typeof g?.id === 'string' && MBID.test(g.id) && typeof g.title === 'string' && foldForSearch(g.title) === foldForSearch(title) && typeof credit === 'string' && foldForSearch(credit) === foldForSearch(artist))
			return g.id;
	}
	return null;
}

function genres(value: unknown): string | null {
	const list = Array.isArray(value) ? value : [];
	const names = list
		.map((g) => record(g))
		.filter((g): g is Record<string, unknown> => !!g && typeof g.name === 'string')
		.sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0))
		.slice(0, MAX_GENRES)
		.map((g) => g.name as string);
	return names.length ? names.join(', ') : null;
}

/** Facts from a MusicBrainz artist (`/ws/2/artist/<id>?inc=url-rels+genres`). */
export function aboutArtistFromMusicBrainz(value: unknown): AboutFromMusicBrainz | null {
	const artist = record(value);
	if (!artist || typeof artist.id !== 'string' || !MBID.test(artist.id)) return null;
	const person = artist.type === 'Person';
	const span = record(artist['life-span']);
	const facts: AboutFact[] = [];
	const begin = year(span?.begin);
	if (begin) facts.push({ kind: person ? 'born' : 'formed', value: begin });
	const end = year(span?.end);
	if (end && span?.ended === true) facts.push({ kind: person ? 'died' : 'ended', value: end });
	if (typeof artist.country === 'string' && /^[A-Z]{2}$/.test(artist.country) && artist.country !== 'XW') facts.push({ kind: 'country', value: artist.country });
	const g = genres(artist.genres);
	if (g) facts.push({ kind: 'genres', value: g });
	const out: AboutFromMusicBrainz = { facts, musicbrainzUrl: `https://musicbrainz.org/artist/${artist.id}` };
	const wikidata = wikidataFrom((artist.relations as MbRelation[] | undefined) ?? []);
	if (wikidata) out.wikidata = wikidata;
	return out;
}

/** Facts from a MusicBrainz release group (`/ws/2/release-group/<id>?inc=url-rels+genres`). */
export function aboutAlbumFromMusicBrainz(value: unknown): AboutFromMusicBrainz | null {
	const group = record(value);
	if (!group || typeof group.id !== 'string' || !MBID.test(group.id)) return null;
	const facts: AboutFact[] = [];
	const released = year(group['first-release-date']);
	if (released) facts.push({ kind: 'released', value: released });
	const g = genres(group.genres);
	if (g) facts.push({ kind: 'genres', value: g });
	const out: AboutFromMusicBrainz = { facts, musicbrainzUrl: `https://musicbrainz.org/release-group/${group.id}` };
	const wikidata = wikidataFrom((group.relations as MbRelation[] | undefined) ?? []);
	if (wikidata) out.wikidata = wikidata;
	return out;
}

/** Cuts a paragraph at a sentence end, at most `max` characters. */
export function clipSummary(text: string, max = MAX_SUMMARY): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	if (clean.length <= max) return clean;
	const cut = clean.slice(0, max);
	const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
	return end > max / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/**
 * Adds Wikipedia's page summary. Only a plain article counts (`type: "standard"`), never a
 * disambiguation page, and only pictures from Wikimedia's own servers.
 */
export function withWikipedia(about: About, summary: unknown): About {
	const page = record(summary);
	if (page?.type !== 'standard' || typeof page.extract !== 'string' || !page.extract.trim()) return about;
	const url = record(record(page.content_urls)?.desktop)?.page;
	if (typeof url !== 'string' || !url.startsWith('https://en.wikipedia.org/')) return about;
	const out: About = { ...about, summary: clipSummary(page.extract), sourceUrl: url };
	const image = record(page.thumbnail)?.source;
	if (typeof image === 'string' && fromWikimedia(image)) out.image = image;
	return out;
}

/** True for an https address on Wikimedia's own servers (upload. or thumb.wikimedia.org). */
function fromWikimedia(address: string): boolean {
	try {
		const url = new URL(address);
		return url.protocol === 'https:' && url.hostname.endsWith('.wikimedia.org');
	} catch {
		return false;
	}
}
