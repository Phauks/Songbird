/**
 * A song's lyrics for its page, prepared or not (approved mockup, Trevor 2026-12-05: "while on a
 * song page, you should be able to see the lyrics";
 * https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-lyrics-artists). They come from LRCLIB
 * (https://lrclib.net/docs), free with no key, the same source song prep uses (docs/lyrics.md),
 * and the same entry: the relay picks it by song prep's rule (lyrics/found.ts `pickLrclib`). Line
 * times, when LRCLIB has them, let the page follow Full song. Pure TypeScript.
 */
import type { LrclibSync } from '../lyrics/found.ts';

export interface LyricLine {
	/** Seconds from the start, when LRCLIB has line times. */
	at?: number;
	/** The words; empty for the gap between verses. */
	text: string;
}

export interface SongLyrics {
	lines: LyricLine[];
	/** Every line with words has a time. */
	timed: boolean;
	/** What LRCLIB has for the song: times for each word, for each line, or words alone (found.ts `lrclibSync`). */
	sync: Exclude<LrclibSync, 'instrumental' | 'none'>;
}

/** Longest lyrics kept, in lines (our own limit). */
const MAX_LINES = 400;

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/** Blank lines shrink to one gap, with none at the start or end. */
function tidy(lines: LyricLine[]): LyricLine[] {
	const out: LyricLine[] = [];
	for (const line of lines) {
		const text = line.text.trim().slice(0, 300);
		if (!text && (!out.length || !out[out.length - 1].text)) continue;
		out.push(line.at === undefined ? { text } : { at: line.at, text });
		if (out.length >= MAX_LINES) break;
	}
	while (out.length && !out[out.length - 1].text) out.pop();
	return out;
}

const STAMP = /\[(\d{1,3}):(\d{2}(?:[.:]\d{1,3})?)\]/g;

/** LRC text ("[01:02.50] words") into timed lines, in time order. */
export function parseLrc(text: string): LyricLine[] {
	const lines: LyricLine[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const stamps = [...raw.matchAll(STAMP)];
		if (!stamps.length) continue;
		const words = raw.replace(STAMP, '').trim();
		for (const stamp of stamps) {
			const at = Number(stamp[1]) * 60 + Number(stamp[2].replace(':', '.'));
			if (Number.isFinite(at)) lines.push({ at, text: words });
		}
	}
	return lines.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

/** One LRCLIB record (`/api/get`, or a `/api/search` hit) into lyrics; null for none or instrumental. */
export function lyricsFromLrclib(value: unknown): SongLyrics | null {
	const found = record(value);
	if (!found || found.instrumental === true) return null;
	if (typeof found.syncedLyrics === 'string' && found.syncedLyrics.trim()) {
		const lines = tidy(parseLrc(found.syncedLyrics));
		if (lines.some((line) => line.text)) return { lines, timed: true, sync: found.hasWordSync === true ? 'words' : 'lines' };
	}
	if (typeof found.plainLyrics === 'string' && found.plainLyrics.trim()) {
		const lines = tidy(found.plainLyrics.split(/\r?\n/).map((text) => ({ text })));
		if (lines.length) return { lines, timed: false, sync: 'plain' };
	}
	return null;
}

/** The line being sung at `seconds`: the last line with words that has started; -1 before the first. */
export function lineAt(lyrics: SongLyrics, seconds: number): number {
	if (!lyrics.timed) return -1;
	let index = -1;
	lyrics.lines.forEach((line, i) => {
		if (line.text && line.at !== undefined && line.at <= seconds) index = i;
	});
	return index;
}
