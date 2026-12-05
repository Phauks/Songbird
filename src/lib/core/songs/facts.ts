/**
 * Song facts: turning what MusicBrainz, Wikidata and Wikipedia say about a song into short
 * lines for the TV and phones, and choosing which one shows when (docs/facts.md). Pure, so the
 * relay and the screens share it and Vitest covers it. Network calls live in relay/src/facts.ts.
 */
import type { Fact, FactKind, FactWords, SongIds } from '../ports.ts';
import type { Song } from './songs.ts';
import { foldForSearch } from '../languages/text.ts';

/** Longest fact, in characters, so one fits the Soundstage side panel (StageSidePanel.svelte). */
export const FACT_MAX_LENGTH = 160;
/** Most facts kept per song. */
export const MAX_FACTS_PER_SONG = 12;
/** Most facts the host can hide in one room. */
export const MAX_HIDDEN_FACTS = 500;
/**
 * Until lyric timing knows where the instrumental breaks are, "intros and breaks" means the
 * first this many seconds of a song (our own choice, to keep the singer's lyrics clear).
 */
export const INTRO_SECONDS = 30;

/** `stories`: facts a text model picks from the whole Wikipedia article (fact-stories.ts). */
export const FACT_SOURCES = ['musicbrainz', 'wikidata', 'wikipedia', 'stories'] as const;
export type FactSource = (typeof FACT_SOURCES)[number];

export const FACT_INTERVALS = [30, 60, 90, 120] as const;
export type FactInterval = (typeof FACT_INTERVALS)[number];

/** Where facts show and which sources fill them; every place is the host's choice. */
export interface FactSettings {
	/** Facts taking turns with Up next in the Soundstage side panel while someone sings. */
	strip: 'off' | 'intro' | 'always';
	/** Facts in the side panel while the next singer gets ready. */
	betweenSongs: boolean;
	/** Facts from the library when the queue is empty, like a music TV channel. */
	idleChannel: boolean;
	/** "About this song" on phones. */
	phone: boolean;
	/** Genius notes beside lyric lines (needs Genius and lyric timing, so off for now). */
	lyricNotes: boolean;
	/** Seconds between facts on the facts channel. */
	interval: FactInterval;
	sources: Record<FactSource, boolean>;
}

export const DEFAULT_FACT_SETTINGS: FactSettings = {
	strip: 'intro',
	betweenSongs: true,
	idleChannel: true,
	phone: true,
	lyricNotes: false,
	interval: 90,
	sources: { musicbrainz: true, wikidata: true, wikipedia: true, stories: true }
};

/** What is kept for one song, in the host's own object on the relay (relay/src/host.ts). */
export interface SongFacts {
	song: Song;
	/** When the sources were asked, in milliseconds since 1970. */
	fetchedAt: number;
	ids: SongIds;
	facts: Fact[];
	/** Sources that failed (offline, busy), so they are asked again later. */
	incomplete?: string[];
	/** Set once a text model has picked story facts from the article (fact-stories.ts). */
	stories?: { model: string; at: number };
}

/** Most interesting first: stories and chart runs before dates. Our own ranking. */
const KIND_ORDER: readonly FactKind[] = ['story', 'chart', 'award', 'credit', 'release', 'stat', 'lyric-note'];

const MONTHS = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December'
];

// ---------------------------------------------------------------------------------------------
// Settings

export function parseFactSettings(value: unknown): Partial<FactSettings> | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<FactSettings> = {};
	if ('strip' in input) {
		if (input.strip !== 'off' && input.strip !== 'intro' && input.strip !== 'always') return null;
		out.strip = input.strip;
	}
	for (const key of ['betweenSongs', 'idleChannel', 'phone', 'lyricNotes'] as const)
		if (key in input) {
			if (typeof input[key] !== 'boolean') return null;
			out[key] = input[key] as boolean;
		}
	if ('interval' in input) {
		if (!FACT_INTERVALS.includes(input.interval as FactInterval)) return null;
		out.interval = input.interval as FactInterval;
	}
	if ('sources' in input) {
		const sources = input.sources;
		if (typeof sources !== 'object' || sources === null) return null;
		const entries = Object.entries(sources as Record<string, unknown>);
		if (!entries.length || !entries.every(([key, on]) => FACT_SOURCES.includes(key as FactSource) && typeof on === 'boolean'))
			return null;
		out.sources = Object.fromEntries(entries) as Record<FactSource, boolean>;
	}
	return Object.keys(out).length ? out : null;
}

/** Applies a change from Admin; `sources` merges, so one switch does not reset the others. */
export function changeFactSettings(current: FactSettings, change: Partial<FactSettings>): FactSettings {
	return { ...current, ...change, sources: { ...current.sources, ...change.sources } };
}

// ---------------------------------------------------------------------------------------------
// Which fact shows when

/** The facts the host has not hidden, most interesting kinds first, song before artist. */
export function visibleFacts(facts: readonly Fact[], hidden: readonly string[] = []): Fact[] {
	const hide = new Set(hidden);
	const rank = (fact: Fact) => KIND_ORDER.indexOf(fact.kind) + (fact.about === 'song' ? 0 : KIND_ORDER.length);
	return facts
		.map((fact, index) => ({ fact, index }))
		.filter(({ fact }) => !hide.has(fact.id))
		.sort((a, b) => rank(a.fact) - rank(b.fact) || a.index - b.index)
		.map(({ fact }) => fact);
}

/**
 * The fact on screen after `seconds`, changing every `interval` seconds and cycling. Worked out
 * from the clock alone, so every screen shows the same fact without keeping any state.
 */
export function factAt<T>(facts: readonly T[], seconds: number, interval: number): T | null {
	if (!facts.length) return null;
	const step = Math.floor(Math.max(0, seconds) / Math.max(1, interval));
	return facts[step % facts.length];
}

/** Whether facts take turns in the Soundstage side panel at this point of the song. */
export function stripShowing(settings: FactSettings, elapsedSeconds: number): boolean {
	if (settings.strip === 'always') return true;
	if (settings.strip === 'intro') return elapsedSeconds < INTRO_SECONDS;
	return false;
}

/** Hides or shows one fact again; the list keeps the newest MAX_HIDDEN_FACTS. */
export function setHidden(hidden: readonly string[], factId: string, hide: boolean): string[] {
	const rest = hidden.filter((id) => id !== factId);
	return hide ? [...rest, factId].slice(-MAX_HIDDEN_FACTS) : rest;
}

// ---------------------------------------------------------------------------------------------
// Text

/** A short, stable id from a string (FNV-1a), for fact ids. */
export function hashText(text: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(36);
}

/** Abbreviations that end in a full stop without ending a sentence. */
const ABBREVIATIONS = /(?:\b(?:No|Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|Vol|feat|approx|Inc|Ltd|Co)|\b[A-Z](?:\.[A-Z])*)\.$/;

/** Splits prose into sentences, keeping "No. 1" and "U.S." in one piece. */
export function sentences(text: string): string[] {
	const parts = text
		.replace(/\s+/g, ' ')
		.trim()
		.split(/(?<=[.!?]["”')]?)\s+(?=["“(]?[A-Z0-9])/);
	const out: string[] = [];
	for (const part of parts) {
		if (out.length && ABBREVIATIONS.test(out[out.length - 1])) out[out.length - 1] += ` ${part}`;
		else if (part) out.push(part);
	}
	return out;
}

/** Cuts a sentence that is too long at a word, with an ellipsis. */
export function trimFact(text: string, max = FACT_MAX_LENGTH): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	if (clean.length <= max) return clean;
	const cut = clean.slice(0, max - 1);
	const space = cut.lastIndexOf(' ');
	return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, '')}…`;
}

/** Packs sentences into facts of at most `max` characters each, in order. */
export function packSentences(text: string, max = FACT_MAX_LENGTH, limit = 4): string[] {
	const out: string[] = [];
	let current = '';
	for (const sentence of sentences(text)) {
		if (out.length >= limit) break;
		if (current && `${current} ${sentence}`.length <= max) current = `${current} ${sentence}`;
		else {
			if (current) out.push(current);
			current = trimFact(sentence, max);
		}
	}
	if (current && out.length < limit) out.push(current);
	return out;
}

/** "A", "A and B", "A, B and C": English, for a fact's `text` fallback and id. Screens use `words` (src/lib/client/words.ts factText). */
export function joinNames(names: readonly string[]): string {
	const unique = [...new Set(names.filter(Boolean))];
	if (unique.length <= 1) return unique[0] ?? '';
	return `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}`;
}

/**
 * A date as people read it in the US (the host's locale; our assumption): "July 27, 1987",
 * "July 1987" or "1987", from "1987-07-27", "1987-07" or "1987".
 */
export function readableDate(date: string): string | null {
	const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(date);
	if (!match) return null;
	const [, year, month, day] = match;
	const name = month ? MONTHS[Number(month) - 1] : undefined;
	if (!name) return year;
	return day && Number(day) > 0 ? `${name} ${Number(day)}, ${year}` : `${name} ${year}`;
}

/** "1987", "1987-07" or "1987-07-27" from a date that may carry a time or zero month and day. */
export function isoDate(date: string): string {
	const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(date);
	if (!match) return '';
	const [, year, month, day] = match;
	if (!month || month === '00') return year;
	return day && day !== '00' ? `${year}-${month}-${day}` : `${year}-${month}`;
}

const names = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every((name) => typeof name === 'string');
const yearOrNull = (value: unknown) => value === null || (typeof value === 'string' && /^\d{4}$/.test(value));

/** Whether saved fact words have the shape the screens expect; anything else falls back to `text`. */
export function isFactWords(value: unknown): value is FactWords {
	const w = value as Record<string, unknown> | null;
	if (typeof w !== 'object' || w === null) return false;
	switch (w.id) {
		case 'written-by':
		case 'produced-by':
			return names(w.names);
		case 'music-words-by':
			return names(w.music) && names(w.lyrics);
		case 'released':
			return typeof w.date === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(w.date) && typeof w.first === 'boolean';
		case 'number-ones':
			return typeof w.count === 'number' && typeof w.chart === 'string';
		case 'chart-peak':
			return typeof w.rank === 'number' && typeof w.chart === 'string' && yearOrNull(w.year);
		case 'award-won':
			return typeof w.award === 'string' && yearOrNull(w.year);
		case 'award-nominated':
			return typeof w.award === 'string';
		case 'recorded-at':
			return names(w.places);
		default:
			return false;
	}
}

/** Builds a fact with a stable id. */
export function makeFact(
	songId: string,
	source: string,
	fields: Omit<Fact, 'id' | 'text'> & { text: string }
): Fact {
	const text = trimFact(fields.text);
	return { ...fields, text, id: `${source}:${hashText(`${songId}\n${text}`)}` };
}

/**
 * Puts facts from several sources together: drops repeats (the same words, or a second release
 * date or writer list from a later source) and keeps at most MAX_FACTS_PER_SONG.
 */
export function mergeFacts(lists: readonly (readonly Fact[])[]): Fact[] {
	const seen = new Set<string>();
	const out: Fact[] = [];
	for (const fact of lists.flat()) {
		const words = foldForSearch(fact.text);
		const topic =
			fact.kind === 'release' && /^(first )?released\b/.test(words)
				? 'release-date'
				: /^(written by|music by)\b/.test(words)
					? 'writers'
					: /^produced by\b/.test(words)
						? 'producers'
						: `text:${words}`;
		if (seen.has(topic) || seen.has(`text:${words}`)) continue;
		seen.add(topic);
		seen.add(`text:${words}`);
		out.push(fact);
	}
	return out.slice(0, MAX_FACTS_PER_SONG);
}

// ---------------------------------------------------------------------------------------------
// Which facts are worth showing

/**
 * Most people a writer line may name. A longer line is only a list of names (Trevor, 2026-12-04:
 * "some facts are lame, like who wrote a song ... if it is just a list"); the number is our own choice.
 */
export const MAX_WRITERS_SHOWN = 2;

/** Words that make a sentence worth keeping even when it names writers or restates the song. */
const NEWS = /\d|\b(chart|award|grammy|number|peak|sold|million|record(ed|ing)? (deal|label)|hit|original(ly)?|cover(ed)?|inspired|banned|famous)/i;

/**
 * A Wikipedia sentence with nothing a singer or guest would find interesting: a list of
 * writers or producers ("It was written by A, B and C"), or an opening that only says what the
 * song is ("X is a song by the band Y"). Our own rules, from Trevor's feedback (2026-12-04).
 */
export function dullSentence(sentence: string): boolean {
	if (NEWS.test(sentence)) return false;
	if (/\b(co-)?(written|composed|produced|penned)\b[^.]*\bby\b/i.test(sentence)) return true;
	return /\b(is|was) an? \b[^.]*\b(song|single|track|ballad)\b/i.test(sentence) && sentence.length < 140;
}

/** The names in a credit fact, from its words or, for older saved facts, its English text. */
function creditNames(fact: Fact): string[] {
	const words = fact.words;
	if (words?.id === 'written-by' || words?.id === 'produced-by') return words.names;
	if (words?.id === 'music-words-by') return [...new Set([...words.music, ...words.lyrics])];
	const list = /\bby (.*)\.$/.exec(fact.text)?.[1] ?? '';
	return list.split(/,\s*|\s+and\s+|,?\s*words by\s+/).filter(Boolean);
}

/**
 * Whether a fact is worth showing for a song by `artist`. Producer lists and long writer lists
 * are dropped; a writer line stays only when one or two people wrote the song and the singer is
 * not one of them ("Written by Prince." on a Sinéad O'Connor song). Story lines made only of dull
 * sentences are dropped too. Applied when facts are collected and when saved ones are read, so
 * facts kept before this rule are cleaned as well.
 */
export function interestingFact(fact: Fact, artist: string): boolean {
	if (fact.kind === 'credit') {
		if (fact.words?.id === 'produced-by' || /^produced by\b/i.test(fact.text)) return false;
		const names = creditNames(fact);
		if (names.length > MAX_WRITERS_SHOWN) return false;
		const singer = foldForSearch(artist);
		return !names.some((name) => {
			const folded = foldForSearch(name);
			return !!folded && !!singer && (singer.includes(folded) || folded.includes(singer));
		});
	}
	if (fact.kind === 'story') return !sentences(fact.text).every(dullSentence);
	return true;
}

// ---------------------------------------------------------------------------------------------
// MusicBrainz (https://musicbrainz.org/doc/MusicBrainz_API; core data CC0)

export interface MbRelation {
	type?: string;
	'target-type'?: string;
	url?: { resource?: string };
	work?: { id?: string; title?: string };
	artist?: { name?: string };
}

export interface MbRecording {
	id: string;
	title?: string;
	length?: number | null;
	'first-release-date'?: string;
	relations?: MbRelation[];
}

export interface MbWork {
	id: string;
	relations?: MbRelation[];
}

const MB_RECORDING = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Reads a recording list (an ISRC lookup or a search), dropping anything odd. */
export function parseMbRecordings(value: unknown): MbRecording[] {
	const list = (value as { recordings?: unknown })?.recordings;
	if (!Array.isArray(list)) return [];
	return list.filter(
		(item): item is MbRecording => typeof item === 'object' && item !== null && MB_RECORDING.test((item as MbRecording).id)
	);
}

/**
 * Of the recordings MusicBrainz knows for an ISRC or a search, the one closest in length to
 * the catalogue's song (within 10 s, our own tolerance), earliest release first on a tie.
 */
export function pickRecording(recordings: readonly MbRecording[], song: Song): MbRecording | null {
	const scored = recordings
		.filter((item) => typeof item.length === 'number' && Math.abs(item.length / 1000 - song.duration) <= 10)
		.sort(
			(a, b) =>
				Math.abs((a.length ?? 0) / 1000 - song.duration) - Math.abs((b.length ?? 0) / 1000 - song.duration) ||
				(a['first-release-date'] ?? '9999').localeCompare(b['first-release-date'] ?? '9999')
		);
	return scored[0] ?? (recordings.length === 1 && recordings[0].length == null ? recordings[0] : null);
}

/** The work (the composition) a recording performs. */
export function workOf(recording: MbRecording): string | null {
	const relation = recording.relations?.find((item) => item.type === 'performance' && item.work?.id);
	return relation?.work?.id && MB_RECORDING.test(relation.work.id) ? relation.work.id : null;
}

/** A Wikidata item linked from MusicBrainz relations, such as "Q123". */
export function wikidataFrom(relations: readonly MbRelation[] = []): string | null {
	for (const relation of relations) {
		const match = /^https:\/\/www\.wikidata\.org\/wiki\/(Q\d+)$/.exec(relation.url?.resource ?? '');
		if (relation.type === 'wikidata' && match) return match[1];
	}
	return null;
}

/** Facts from a recording and its work: who wrote it and when it first came out. */
export function factsFromMusicBrainz(songId: string, recording: MbRecording, work: MbWork | null): Fact[] {
	const facts: Fact[] = [];
	const url = `https://musicbrainz.org/recording/${recording.id}`;
	const names = (types: string[]) =>
		(work?.relations ?? [])
			.filter((item) => types.includes(item.type ?? '') && item.artist?.name)
			.map((item) => item.artist!.name!);
	const writers = names(['writer']);
	const composers = names(['composer']);
	const lyricists = names(['lyricist']);
	const base = { about: 'song' as const, sourceName: 'MusicBrainz', sourceUrl: work ? `https://musicbrainz.org/work/${work.id}` : url };
	if (writers.length)
		facts.push(
			makeFact(songId, 'musicbrainz', { ...base, kind: 'credit', text: `Written by ${joinNames(writers)}.`, words: { id: 'written-by', names: writers } })
		);
	else if (composers.length && lyricists.length && joinNames(composers) !== joinNames(lyricists))
		facts.push(
			makeFact(songId, 'musicbrainz', {
				...base,
				kind: 'credit',
				text: `Music by ${joinNames(composers)}, words by ${joinNames(lyricists)}.`,
				words: { id: 'music-words-by', music: composers, lyrics: lyricists }
			})
		);
	else if (composers.length || lyricists.length)
		facts.push(
			makeFact(songId, 'musicbrainz', {
				...base,
				kind: 'credit',
				text: `Written by ${joinNames([...composers, ...lyricists])}.`,
				words: { id: 'written-by', names: [...composers, ...lyricists] }
			})
		);
	const releaseDate = recording['first-release-date'] ?? '';
	const released = readableDate(releaseDate);
	if (released)
		facts.push(
			makeFact(songId, 'musicbrainz', {
				about: 'song',
				kind: 'release',
				sourceName: 'MusicBrainz',
				sourceUrl: url,
				text: `First released ${/,/.test(released) ? 'on' : 'in'} ${released}.`,
				words: { id: 'released', date: isoDate(releaseDate), first: true }
			})
		);
	return facts;
}

// ---------------------------------------------------------------------------------------------
// Wikidata (https://www.wikidata.org/wiki/Wikidata:Licensing; structured data CC0)

interface WdSnak {
	snaktype?: string;
	datavalue?: { value?: unknown };
}

interface WdStatement {
	rank?: string;
	mainsnak?: WdSnak;
	qualifiers?: Record<string, WdSnak[]>;
}

export interface WdEntity {
	id: string;
	claims?: Record<string, WdStatement[]>;
	sitelinks?: Record<string, { title?: string }>;
}

/** Wikidata properties used (each label checked through Wikidata's API on 2026-12-03). */
const P = {
	isrc: 'P1243',
	musicbrainzRecording: 'P4404',
	genius: 'P6218',
	chartedIn: 'P2291',
	published: 'P577',
	composer: 'P86',
	lyricist: 'P676',
	producer: 'P162',
	award: 'P166',
	nominated: 'P1411',
	recordedAt: 'P483',
	ranking: 'P1352',
	pointInTime: 'P585'
} as const;

/** Reads one entity from a wbgetentities answer. */
export function parseWdEntity(value: unknown, id: string): WdEntity | null {
	const entity = (value as { entities?: Record<string, unknown> })?.entities?.[id];
	if (typeof entity !== 'object' || entity === null || (entity as WdEntity).id !== id) return null;
	return entity as WdEntity;
}

function statements(entity: WdEntity, property: string): WdStatement[] {
	return (entity.claims?.[property] ?? []).filter(
		(item) => item.rank !== 'deprecated' && item.mainsnak?.snaktype === 'value'
	);
}

function itemId(snak: WdSnak | undefined): string | null {
	const value = snak?.datavalue?.value as { id?: unknown } | undefined;
	return typeof value?.id === 'string' && /^Q\d+$/.test(value.id) ? value.id : null;
}

function timeOf(snak: WdSnak | undefined): string | null {
	const value = snak?.datavalue?.value as { time?: unknown; precision?: unknown } | undefined;
	if (typeof value?.time !== 'string') return null;
	const match = /^\+(\d{4})-(\d{2})-(\d{2})/.exec(value.time);
	if (!match) return null;
	const precision = typeof value.precision === 'number' ? value.precision : 9;
	if (precision >= 11 && match[3] !== '00') return `${match[1]}-${match[2]}-${match[3]}`;
	if (precision >= 10 && match[2] !== '00') return `${match[1]}-${match[2]}`;
	return match[1];
}

function amountOf(snak: WdSnak | undefined): number | null {
	const value = snak?.datavalue?.value as { amount?: unknown } | undefined;
	const amount = typeof value?.amount === 'string' ? Number(value.amount) : NaN;
	return Number.isFinite(amount) ? amount : null;
}

/** The items whose English names the facts need, for one labels request. */
export function wikidataLabelIds(entity: WdEntity): string[] {
	const ids = new Set<string>();
	for (const property of [P.composer, P.lyricist, P.producer, P.award, P.nominated, P.chartedIn, P.recordedAt])
		for (const statement of statements(entity, property)) {
			const id = itemId(statement.mainsnak);
			if (id) ids.add(id);
		}
	return [...ids].slice(0, 50);
}

/** English labels from a wbgetentities answer with props=labels. */
export function parseWdLabels(value: unknown): Record<string, string> {
	const entities = (value as { entities?: Record<string, { labels?: { en?: { value?: unknown } } }> })?.entities ?? {};
	const out: Record<string, string> = {};
	for (const [id, entity] of Object.entries(entities)) {
		const label = entity?.labels?.en?.value;
		if (typeof label === 'string' && label.length <= 120) out[id] = label;
	}
	return out;
}

/** The English Wikipedia article for an item, if it has one. */
export function enwikiTitle(entity: WdEntity): string | null {
	const title = entity.sitelinks?.enwiki?.title;
	return typeof title === 'string' && title.length <= 250 ? title : null;
}

/** IDs Wikidata holds for other sources. */
export function idsFromWikidata(entity: WdEntity): SongIds {
	const ids: SongIds = { wikidata: entity.id };
	const text = (property: string) => {
		const value = statements(entity, property)[0]?.mainsnak?.datavalue?.value;
		return typeof value === 'string' ? value : undefined;
	};
	const wikipedia = enwikiTitle(entity);
	if (wikipedia) ids.wikipedia = wikipedia;
	const genius = text(P.genius);
	if (genius) ids.genius = genius;
	const musicbrainz = text(P.musicbrainzRecording);
	if (musicbrainz) ids.musicbrainz = musicbrainz;
	return ids;
}

/** "the UK Singles Chart", for the English `text`. */
function chartName(label: string): string {
	return `the ${chartLabel(label)}`;
}

/** The chart's name without an English "the", for `words`; each language adds its own. */
function chartLabel(label: string): string {
	return label.replace(/^the\s+/i, '');
}

/** Facts from a song's Wikidata item: release, writers, producers, chart peaks and awards. */
export function factsFromWikidata(songId: string, entity: WdEntity, labels: Record<string, string>): Fact[] {
	const base = { about: 'song' as const, sourceName: 'Wikidata', sourceUrl: `https://www.wikidata.org/wiki/${entity.id}` };
	const facts: Fact[] = [];
	const add = (kind: FactKind, text: string, words: FactWords) => facts.push(makeFact(songId, 'wikidata', { ...base, kind, text, words }));
	const named = (property: string) =>
		statements(entity, property)
			.map((statement) => labels[itemId(statement.mainsnak) ?? ''])
			.filter((label): label is string => !!label);

	const dates = statements(entity, P.published)
		.map((statement) => timeOf(statement.mainsnak))
		.filter((date): date is string => !!date)
		.sort();
	const released = dates.length ? readableDate(dates[0]) : null;
	if (released) add('release', `Released ${/,/.test(released) ? 'on' : 'in'} ${released}.`, { id: 'released', date: isoDate(dates[0]), first: false });

	const composers = named(P.composer);
	const lyricists = named(P.lyricist);
	if (composers.length && lyricists.length && joinNames(composers) !== joinNames(lyricists))
		add('credit', `Music by ${joinNames(composers)}, words by ${joinNames(lyricists)}.`, { id: 'music-words-by', music: composers, lyrics: lyricists });
	else if (composers.length || lyricists.length)
		add('credit', `Written by ${joinNames([...composers, ...lyricists])}.`, { id: 'written-by', names: [...composers, ...lyricists] });

	const producers = named(P.producer);
	if (producers.length) add('credit', `Produced by ${joinNames(producers.slice(0, 4))}.`, { id: 'produced-by', names: producers.slice(0, 4) });

	const peaks = statements(entity, P.chartedIn)
		.map((statement) => ({
			chart: labels[itemId(statement.mainsnak) ?? ''],
			rank: amountOf(statement.qualifiers?.[P.ranking]?.[0]),
			year: timeOf(statement.qualifiers?.[P.pointInTime]?.[0])?.slice(0, 4) ?? null
		}))
		.filter((peak): peak is { chart: string; rank: number; year: string | null } => !!peak.chart && peak.rank !== null && peak.rank >= 1)
		.sort((a, b) => a.rank - b.rank);
	// One line per chart, at its best position.
	const best = peaks.filter((peak, index) => peaks.findIndex((other) => other.chart === peak.chart) === index);
	const numberOnes = best.filter((peak) => peak.rank === 1);
	if (numberOnes.length >= 3)
		add('chart', `Reached number 1 on ${numberOnes.length} charts, including ${chartName(numberOnes[0].chart)}.`, {
			id: 'number-ones',
			count: numberOnes.length,
			chart: chartLabel(numberOnes[0].chart)
		});
	for (const peak of best.slice(0, numberOnes.length >= 3 ? 1 : 2))
		add('chart', `Reached number ${peak.rank} on ${chartName(peak.chart)}${peak.year ? ` in ${peak.year}` : ''}.`, {
			id: 'chart-peak',
			rank: peak.rank,
			chart: chartLabel(peak.chart),
			year: peak.year
		});

	for (const statement of statements(entity, P.award).slice(0, 3)) {
		const award = labels[itemId(statement.mainsnak) ?? ''];
		const year = timeOf(statement.qualifiers?.[P.pointInTime]?.[0])?.slice(0, 4);
		if (award)
			add('award', `Won ${/^the\b/i.test(award) ? award : `the ${award}`}${year ? ` in ${year}` : ''}.`, { id: 'award-won', award, year: year ?? null });
	}
	for (const statement of statements(entity, P.nominated).slice(0, 2)) {
		const award = labels[itemId(statement.mainsnak) ?? ''];
		if (award) add('award', `Nominated for ${/^the\b/i.test(award) ? award : `the ${award}`}.`, { id: 'award-nominated', award });
	}

	const studios = named(P.recordedAt);
	if (studios.length) add('story', `Recorded at ${joinNames(studios.slice(0, 2))}.`, { id: 'recorded-at', places: studios.slice(0, 2) });
	return facts;
}

// ---------------------------------------------------------------------------------------------
// Wikipedia (https://www.mediawiki.org/wiki/Specs/Summary/1.3.0; text CC BY-SA 4.0)

/** Facts from an article summary, credited to the article with its license. */
export function factsFromWikipedia(songId: string, value: unknown): Fact[] {
	const summary = value as { type?: unknown; extract?: unknown; content_urls?: { desktop?: { page?: unknown } } };
	if (summary?.type !== 'standard' || typeof summary.extract !== 'string') return [];
	const page = summary.content_urls?.desktop?.page;
	if (typeof page !== 'string' || !page.startsWith('https://en.wikipedia.org/')) return [];
	const kept = sentences(summary.extract.slice(0, 4000)).filter((sentence) => !dullSentence(sentence));
	return packSentences(kept.join(' ')).map((text) =>
		makeFact(songId, 'wikipedia', {
			about: 'song',
			kind: 'story',
			text,
			sourceName: 'Wikipedia',
			sourceUrl: page,
			license: 'CC BY-SA 4.0'
		})
	);
}

/** Letters and digits only, lower case, for loose comparisons of titles and names, in any script. */
function loose(text: string): string {
	return foldForSearch(text);
}

/** A song title without "(Remastered 2009)", "- Radio Edit" or "feat. X". */
export function baseTitle(title: string): string {
	return title
		.replace(/\s*[([][^)\]]*[)\]]/g, '')
		.replace(/\s+-\s+.*$/, '')
		.replace(/\s+(feat|ft)\.?\s.*$/i, '')
		.trim();
}

/**
 * Of English Wikipedia search results, the first article named after the song: "Song",
 * "Song (song)" or "Song (Artist song)". The summary is checked again for the artist later.
 */
export function pickWikipediaTitle(value: unknown, song: Song): string | null {
	const results = (value as { query?: { search?: { title?: unknown }[] } })?.query?.search;
	if (!Array.isArray(results)) return null;
	const wanted = loose(baseTitle(song.title));
	for (const result of results) {
		if (typeof result?.title !== 'string') continue;
		const title = result.title;
		const name = loose(title.replace(/\s*\([^)]*\)$/, ''));
		const note = /\(([^)]*)\)$/.exec(title)?.[1] ?? '';
		if (name === wanted && (!note || /\bsong\b|\bsingle\b/i.test(note))) return title;
	}
	return null;
}

/** True when an article summary is about this song: it names the artist. */
export function summaryIsAbout(value: unknown, song: Song): boolean {
	const extract = (value as { extract?: unknown })?.extract;
	if (typeof extract !== 'string') return false;
	const artist = loose(song.artist.split(/,|&| and | feat/i)[0]);
	return artist.length > 0 && loose(extract).includes(artist);
}

/** The Wikidata item an article summary names. */
export function summaryItem(value: unknown): string | null {
	const item = (value as { wikibase_item?: unknown })?.wikibase_item;
	return typeof item === 'string' && /^Q\d+$/.test(item) ? item : null;
}

/** The first item a Wikidata search found. */
export function searchItem(value: unknown): string | null {
	const title = (value as { query?: { search?: { title?: unknown }[] } })?.query?.search?.[0]?.title;
	return typeof title === 'string' && /^Q\d+$/.test(title) ? title : null;
}

// ---------------------------------------------------------------------------------------------
// The saved file

/** Reads a saved facts file, keeping only well-formed facts. */
export function parseSongFacts(value: unknown): SongFacts | null {
	const data = value as Partial<SongFacts> | null;
	if (typeof data !== 'object' || data === null || typeof data.fetchedAt !== 'number' || !Array.isArray(data.facts)) return null;
	const song = data.song;
	if (typeof song?.id !== 'string' || typeof song.title !== 'string' || typeof song.artist !== 'string') return null;
	const facts = data.facts.filter(
		(fact): fact is Fact =>
			typeof fact?.id === 'string' &&
			typeof fact.text === 'string' &&
			fact.text.length <= FACT_MAX_LENGTH + 1 &&
			KIND_ORDER.includes(fact.kind) &&
			typeof fact.sourceName === 'string' &&
			typeof fact.sourceUrl === 'string' &&
			/^https:\/\//.test(fact.sourceUrl)
	);
	for (const fact of facts) if ('words' in fact && !isFactWords(fact.words)) delete fact.words;
	const out: SongFacts = { song, fetchedAt: data.fetchedAt, ids: typeof data.ids === 'object' && data.ids ? data.ids : {}, facts };
	if (Array.isArray(data.incomplete)) out.incomplete = data.incomplete.filter((source) => typeof source === 'string');
	return out;
}
