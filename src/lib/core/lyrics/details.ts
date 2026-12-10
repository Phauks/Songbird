/**
 * Lyrics details for the host (approved mockup "Lyrics details", Trevor 2026-12-06:
 * https://claude.ai/artifact/DzVg5z71yrzYUTHkZrtJ6V round 6): where a song's words and times came
 * from and how well the timing went, read from the two files song prep keeps, `lyrics.json`
 * (the timed words and the timing report, lyrics/src/pipeline.rs `Report`) and
 * `lyrics.found.json` (what `songbird-lyrics fetch` found). For diagnostics, so the host can see
 * which songs to trust.
 */

import type { FoundLyrics, LrclibSync } from './found.ts';
import { isWordTiming, type WordTiming } from './word-timing.ts';

/** Our own estimate of the timing, from the checks below; not a measurement. */
export type TimingEstimate = 'good' | 'fair' | 'rough';

/** How the lines were first placed on the recording (pipeline.rs `Report.placement`). */
export type LinePlacement = 'line-times' | 'line-times+transcript' | 'transcript' | 'spread';

export interface LyricsDetails {
	/** Where the words came from: LRCLIB, or lines the host sent. */
	wordsFrom: 'lrclib' | 'sent';
	lrclibId?: number;
	/** The LRCLIB entry's length in seconds. */
	lrclibSeconds?: number;
	/** The words came with line times. */
	lineTimes: boolean;
	placement?: LinePlacement;
	/** Seconds added to the source's line times to fit this recording. */
	lineShift?: number;
	lines: number;
	/** Lines that came with LRCLIB's own word starts, and those that used them. */
	wordTimedLines: number;
	repairedLines: number;
	/** The Word timing choice the song was timed with (word-timing.ts), when the report says. */
	timedWith?: WordTiming;
	words: number;
	/** Share of words, 0 to 1, squeezed together: three or more starts under 0.1 s apart. */
	squeezed: number;
	/** Share of words, 0 to 1, that the aligner gave no time and that were put between their neighbours. */
	filled: number;
	/** The timing method's version, from the aligner tag ("…/timing-5"). */
	timingVersion?: number;
	aligner?: string;
	estimate: TimingEstimate;
}

/** Words this close together, three in a row, count as squeezed (pipeline.rs `BUNCH_GAP`). */
export const SQUEEZE_GAP = 0.1;

/**
 * Limits for the estimate (our own reading of docs/lyrics.md, not a fit): on hand-marked songs
 * about 6% of our words were squeezed and nine in ten words landed within 0.3 s; on popular
 * songs 16% were, and a squeezed word was right only about half the time.
 */
export const ESTIMATE_LIMITS = { fairSqueezed: 0.05, roughSqueezed: 0.15, fairFilled: 0.03, roughFilled: 0.1 } as const;

const PLACEMENTS: readonly LinePlacement[] = ['line-times', 'line-times+transcript', 'transcript', 'spread'];

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const count = (value: unknown): number => Math.max(0, Math.round(num(value) ?? 0));

/** Which word starts are squeezed: part of a run of three or more under `SQUEEZE_GAP` apart. */
export function squeezedWords(starts: readonly number[]): boolean[] {
	const out = starts.map(() => false);
	for (let i = 0; i + 2 < starts.length; i++) {
		if (starts[i + 1] - starts[i] < SQUEEZE_GAP && starts[i + 2] - starts[i + 1] < SQUEEZE_GAP) out[i] = out[i + 1] = out[i + 2] = true;
	}
	return out;
}

export function timingEstimate(d: Pick<LyricsDetails, 'placement' | 'squeezed' | 'filled'>): TimingEstimate {
	const L = ESTIMATE_LIMITS;
	if (d.placement === 'spread' || d.squeezed > L.roughSqueezed || d.filled > L.roughFilled) return 'rough';
	if (d.placement === 'transcript' || d.squeezed > L.fairSqueezed || d.filled > L.fairFilled) return 'fair';
	return 'good';
}

/**
 * The details from a song's `lyrics.json` and, when kept, its `lyrics.found.json` (both already
 * parsed from JSON). Null when the lyrics file has no timed lines.
 */
export function lyricsDetails(lyrics: unknown, found: unknown): LyricsDetails | null {
	if (typeof lyrics !== 'object' || lyrics === null) return null;
	const doc = lyrics as { lines?: unknown; aligner?: unknown; report?: unknown };
	if (!Array.isArray(doc.lines) || doc.lines.length === 0) return null;
	const report = (typeof doc.report === 'object' && doc.report !== null ? doc.report : {}) as Record<string, unknown>;
	const fetched = (typeof found === 'object' && found !== null ? found : {}) as Record<string, unknown>;
	let words = 0;
	let squeezed = 0;
	for (const line of doc.lines) {
		const ws = (line as { words?: unknown }).words;
		if (!Array.isArray(ws)) continue;
		const starts = ws.map((w) => num((w as { start?: unknown }).start) ?? 0);
		words += starts.length;
		squeezed += squeezedWords(starts).filter(Boolean).length;
	}
	const aligner = typeof doc.aligner === 'string' ? doc.aligner : undefined;
	const version = aligner ? /\/timing-(\d+)$/.exec(aligner) : null;
	const placement = PLACEMENTS.find((p) => p === report.placement);
	const lrclibId = num(fetched.lrclibId);
	const out: LyricsDetails = {
		wordsFrom: lrclibId !== undefined ? 'lrclib' : 'sent',
		lineTimes: fetched.synced === true || (placement !== undefined && placement.startsWith('line-times')),
		lines: doc.lines.length,
		wordTimedLines: count(report.word_timed_lines),
		repairedLines: count(report.repaired_lines),
		words,
		squeezed: words ? squeezed / words : 0,
		filled: words ? Math.min(1, count(report.filled_words) / words) : 0,
		estimate: 'good'
	};
	if (lrclibId !== undefined) out.lrclibId = lrclibId;
	const seconds = num(fetched.lrclibDuration);
	if (seconds !== undefined) out.lrclibSeconds = seconds;
	if (placement) out.placement = placement;
	const shift = num(report.line_offset);
	if (shift !== undefined) out.lineShift = shift;
	if (isWordTiming(report.words_from)) out.timedWith = report.words_from;
	if (version) out.timingVersion = Number(version[1]);
	if (aligner) out.aligner = aligner;
	out.estimate = timingEstimate(out);
	return out;
}

/**
 * What LRCLIB had for a timed song, in one word, as found.ts `lrclibSync` says it before timing.
 * Null when the host sent the words.
 */
export function timedSync(d: Pick<LyricsDetails, 'wordsFrom' | 'lineTimes' | 'wordTimedLines'>): Exclude<LrclibSync, 'instrumental' | 'none'> | null {
	if (d.wordsFrom !== 'lrclib') return null;
	return d.wordTimedLines > 0 ? 'words' : d.lineTimes ? 'lines' : 'plain';
}

/** The LRCLIB entry's own address, for "Open". */
export function lrclibEntryUrl(id: number): string {
	return `https://lrclib.net/api/get/${id}`;
}

/** The aligner's model name from its tag ("audio.cpp@v0.9.8/cohere-transcribe-2.0-nano@c2df7d21/timing-6"). */
export function alignerModel(tag: string): string {
	return tag.split('/')[1]?.split('@')[0] ?? tag;
}

/**
 * The relay's answer for the Lyrics details sheet (relay/src/room-songs.ts): what LRCLIB has
 * (found.ts; null when the host sent the words, or LRCLIB did not answer) and, once the words are
 * timed, the timing details above.
 */
export interface LyricsDetailsAnswer {
	found: FoundLyrics | null;
	timed: LyricsDetails | null;
}
