/**
 * What LRCLIB has for a song, for the host's Lyrics details before its words are timed, and for
 * songs not in the queue (Trevor, 2026-12-07: "lyric details only loads after lyrics have been
 * calculated. shouldn't we show these before? since we can easily identify certain
 * characteristics?" and "should be able to open the lyric details with songs not in queue").
 *
 * Two ways in, giving the same answer: the `lyrics.found.json` song prep keeps (what
 * `songbird-lyrics fetch` found, lyrics/src/main.rs), and the relay's own LRCLIB lookup for a song
 * no rented GPU has looked up yet. The lookup picks an entry by the same rule as
 * lyrics/src/lrclib.rs `find`, so both name the same entry. Pure TypeScript.
 */

/** Our own estimate before timing, from what LRCLIB has; none when there is nothing to time. */
export type ExpectedTiming = 'good' | 'fair' | 'none';

export interface FoundLyrics {
	/** LRCLIB has an entry for the song. */
	found: boolean;
	/** The entry says the song has no words. */
	instrumental: boolean;
	lrclibId?: number;
	/** The entry's length in seconds. */
	lrclibSeconds?: number;
	/** The entry has line times (LRC). */
	lineTimes: boolean;
	/** The entry has LRCLIB's own word starts (its Lyricsfile, `hasWordSync`). */
	wordTimes: boolean;
	/** Lines with words, and the words in them. */
	lines: number;
	words: number;
	expected: ExpectedTiming;
}

/**
 * Seconds an entry's length may be off the catalogue's before it may be another version (live,
 * extended), whose line times would mislead: lyrics/src/lrclib.rs `pick`'s 10 s, our own choice.
 */
export const FAR_LENGTH = 10;
/** Seconds within which a copy counts as the same recording: LRCLIB `/api/get`'s own tolerance (lrclib.rs `SAME_LENGTH`). */
export const SAME_LENGTH = 2;

/**
 * The estimate before timing (our own reading of docs/lyrics.md): line times put about nine in ten
 * words within 0.3 s on our test songs, and only plain words put 61 to 86% there, with some songs
 * timed in the wrong part; an entry far off in length may be another version.
 */
export function expectedTiming(f: Pick<FoundLyrics, 'found' | 'instrumental' | 'lineTimes' | 'lines' | 'lrclibSeconds'>, catalogueSeconds: number): ExpectedTiming {
	if (!f.found || f.instrumental || f.lines === 0) return 'none';
	if (!f.lineTimes) return 'fair';
	if (f.lrclibSeconds !== undefined && catalogueSeconds > 0 && Math.abs(f.lrclibSeconds - catalogueSeconds) > FAR_LENGTH) return 'fair';
	return 'good';
}

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null);
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const STAMP = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g;
const HAS_STAMP = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/;

/** Lines with words, and their words, from lyric texts (LRC time stamps and blank lines left out). */
function count(texts: readonly string[]): { lines: number; words: number } {
	let lines = 0;
	let words = 0;
	for (const raw of texts) {
		const line = raw.replace(STAMP, '').trim();
		if (!line) continue;
		lines++;
		words += line.split(/\s+/).length;
	}
	return { lines, words };
}

/**
 * What LRCLIB has for a song, in one word (Trevor, 2026-12-09: "show synced, word synced or other
 * status"): times for each word, times for each line, words alone, an entry that says the song
 * has no words, or no entry.
 */
export type LrclibSync = 'words' | 'lines' | 'plain' | 'instrumental' | 'none';

export function lrclibSync(f: Pick<FoundLyrics, 'found' | 'instrumental' | 'lineTimes' | 'wordTimes'>): LrclibSync {
	if (!f.found) return 'none';
	if (f.instrumental) return 'instrumental';
	return f.wordTimes ? 'words' : f.lineTimes ? 'lines' : 'plain';
}

const NOTHING: FoundLyrics = { found: false, instrumental: false, lineTimes: false, wordTimes: false, lines: 0, words: 0, expected: 'none' };

function finish(f: Omit<FoundLyrics, 'expected'>, catalogueSeconds: number): FoundLyrics {
	return { ...f, expected: expectedTiming(f, catalogueSeconds) };
}

/** An LRCLIB record (`/api/get`, or a `/api/search` hit), or null for no entry. */
export function foundFromRecord(value: unknown, catalogueSeconds: number): FoundLyrics {
	const r = record(value);
	const id = num(r?.id);
	if (!r || id === undefined) return NOTHING;
	const seconds = num(r.duration);
	const base = { found: true, lrclibId: id, ...(seconds !== undefined ? { lrclibSeconds: seconds } : {}) };
	if (r.instrumental === true) return finish({ ...base, instrumental: true, lineTimes: false, wordTimes: false, lines: 0, words: 0 }, catalogueSeconds);
	const synced = text(r.syncedLyrics);
	const syncedCount = count(synced.split(/\r?\n/).filter((line) => HAS_STAMP.test(line)));
	const lineTimes = syncedCount.lines > 0;
	const { lines, words } = lineTimes ? syncedCount : count(text(r.plainLyrics).split(/\r?\n/));
	return finish({ ...base, instrumental: false, lineTimes, wordTimes: lineTimes && r.hasWordSync === true, lines, words }, catalogueSeconds);
}

/** Song prep's `lyrics.found.json` (the `done` line of `songbird-lyrics fetch`). */
export function foundFromFetch(value: unknown, catalogueSeconds: number): FoundLyrics {
	const f = record(value);
	if (!f || f.found !== true) return NOTHING;
	const id = num(f.lrclibId);
	const seconds = num(f.lrclibDuration);
	const base = {
		found: true,
		...(id !== undefined ? { lrclibId: id } : {}),
		...(seconds !== undefined ? { lrclibSeconds: seconds } : {})
	};
	if (f.instrumental === true) return finish({ ...base, instrumental: true, lineTimes: false, wordTimes: false, lines: 0, words: 0 }, catalogueSeconds);
	const lines = Array.isArray(f.lines) ? f.lines.map((line) => record(line)) : [];
	const { lines: n, words } = count(lines.map((line) => text(line?.text)));
	return finish(
		{ ...base, instrumental: false, lineTimes: f.synced === true, wordTimes: lines.some((line) => Array.isArray(line?.words) && line.words.length > 0), lines: n, words },
		catalogueSeconds
	);
}

interface Rec {
	id: number;
	duration?: number;
	instrumental: boolean;
	synced: boolean;
	plain: boolean;
	wordSync: boolean;
	raw: unknown;
}

function rec(value: unknown): Rec | null {
	const r = record(value);
	const id = num(r?.id);
	if (!r || id === undefined) return null;
	return {
		id,
		duration: num(r.duration),
		instrumental: r.instrumental === true,
		synced: text(r.syncedLyrics).trim() !== '',
		plain: text(r.plainLyrics).trim() !== '',
		wordSync: r.hasWordSync === true,
		raw: value
	};
}

/**
 * The LRCLIB entry song prep would time: lyrics/src/lrclib.rs `find`, `word_timed_close` and `pick`.
 * `exact` is `/api/get`'s answer (null for none), `search` is `/api/search`'s list. An exact match
 * that is instrumental or has word starts stands; otherwise a same-length copy with word starts
 * wins; then the exact match; then, with no exact match, the search hit chosen by `pick`.
 */
export function pickLrclib(exact: unknown, search: unknown, seconds: number | undefined): unknown {
	const hit = rec(exact);
	if (hit && (hit.instrumental || (hit.wordSync && hit.synced))) return hit.raw;
	const hits = (Array.isArray(search) ? search : []).map(rec).filter((r): r is Rec => r !== null);
	const length = seconds && seconds > 0 ? seconds : undefined;
	const off = (r: Rec, d: number | undefined) => (d !== undefined && r.duration !== undefined ? Math.abs(d - r.duration) : 0);
	const wordTimed = (d: number | undefined) => {
		if (d === undefined) return null;
		let best: Rec | null = null;
		for (const r of hits) {
			if (!r.wordSync || !r.synced || r.instrumental || r.duration === undefined || off(r, d) > SAME_LENGTH) continue;
			if (!best || off(r, d) < off(best, d)) best = r;
		}
		return best;
	};
	if (hit) return (wordTimed(length ?? hit.duration) ?? hit).raw;
	const timed = wordTimed(length);
	if (timed) return timed.raw;
	const usable = hits.filter((r) => r.instrumental || r.plain || r.synced).sort((a, b) => off(a, length) - off(b, length));
	return (usable.find((r) => r.synced && off(r, length) <= FAR_LENGTH) ?? usable[0])?.raw ?? null;
}
