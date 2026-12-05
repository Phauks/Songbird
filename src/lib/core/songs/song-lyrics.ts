/**
 * A song's lyrics for its page, prepared or not (approved mockup, Trevor 2026-12-05: "while on a
 * song page, you should be able to see the lyrics";
 * https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-lyrics-artists). They come from LRCLIB
 * (https://lrclib.net/docs), free with no key, the same source song prep uses (docs/lyrics.md).
 * `GET /api/get` matches title, artist, album and length (within 2 seconds); when it finds none,
 * `GET /api/search` is asked and the closest length wins. Line times, when LRCLIB has them, let the
 * page follow Full song. Pure TypeScript.
 */
import { foldForSearch } from '../languages/text.ts';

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
}

/** Longest lyrics kept, in lines (our own limit). */
const MAX_LINES = 400;
/** Search hits whose length is further off than this are not the song (our own choice). */
const MAX_LENGTH_GAP = 10;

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
		if (lines.some((line) => line.text)) return { lines, timed: true };
	}
	if (typeof found.plainLyrics === 'string' && found.plainLyrics.trim()) {
		const lines = tidy(found.plainLyrics.split(/\r?\n/).map((text) => ({ text })));
		if (lines.length) return { lines, timed: false };
	}
	return null;
}

/**
 * The `/api/search` hit for a song: the same artist, and the closest length within ten seconds,
 * with lyrics; timed lyrics win a tie. Null when none fits.
 */
export function bestLrclibHit(value: unknown, song: { artist: string; duration: number }): unknown {
	if (!Array.isArray(value)) return null;
	const artist = foldForSearch(song.artist);
	let best: { hit: unknown; score: number } | null = null;
	for (const item of value) {
		const hit = record(item);
		if (!hit || typeof hit.artistName !== 'string' || !lyricsFromLrclib(hit)) continue;
		const name = foldForSearch(hit.artistName);
		if (!name.includes(artist) && !artist.includes(name)) continue;
		const gap = typeof hit.duration === 'number' && song.duration > 0 ? Math.abs(hit.duration - song.duration) : 0;
		if (gap > MAX_LENGTH_GAP) continue;
		const score = gap - (typeof hit.syncedLyrics === 'string' && hit.syncedLyrics ? 0.5 : 0);
		if (!best || score < best.score) best = { hit, score };
	}
	return best?.hit ?? null;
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
