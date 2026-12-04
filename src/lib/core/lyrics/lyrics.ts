/**
 * Lyrics as the rest of Songbird uses them: reading what the Rust `songbird-lyrics` binary
 * prints and writes (lyrics/ in this repo), checking timed lyrics before they reach a room, and
 * finding the line and word being sung at a moment for the stage highlight. Pure TypeScript; the
 * binary runs on the rented GPU worker (processor/src/jobs.rs), which sends `lyrics.json`.
 */
import type { LyricsLine, LyricsText, TimedLine, TimedLyrics, TimedWord } from '../ports.ts';
import type { Song } from '../songs/songs.ts';

/** What `songbird-lyrics fetch` prints as its final `done` event. */
export interface FetchDone {
	event: 'done';
	found: boolean;
	instrumental?: boolean;
	lrclibId?: number;
	synced?: boolean;
	language?: string | null;
	lines?: { text: string; start?: number | null; end?: number | null; section?: string | null }[];
}

/** The lookup to send LRCLIB: the catalogue's own length, never a music video's (lrclib.rs). */
export function lrclibArgs(song: Song): string[] {
	const args = ['fetch', '--title', song.title, '--artist', song.artist];
	if (song.album) args.push('--album', song.album);
	if (song.duration > 0) args.push('--duration', String(Math.round(song.duration)));
	return args;
}

/** A fetch result as LyricsText; null when nothing was found. Instrumentals have no lines. */
export function lyricsTextFromFetch(done: FetchDone): LyricsText | null {
	if (!done.found) return null;
	const source = `lrclib:${done.lrclibId ?? 'unknown'}`;
	if (done.instrumental) return { lines: [], synced: false, instrumental: true, source };
	const lines: LyricsLine[] = (done.lines ?? [])
		.filter((line) => typeof line.text === 'string' && line.text.trim() !== '')
		.map((line) => {
			const out: LyricsLine = { text: line.text };
			if (typeof line.start === 'number') out.start = line.start;
			if (typeof line.end === 'number') out.end = line.end;
			if (typeof line.section === 'string') out.section = line.section;
			return out;
		});
	if (lines.length === 0) return null;
	return {
		lines,
		synced: lines.every((line) => line.start !== undefined),
		instrumental: false,
		language: done.language ?? undefined,
		source
	};
}

const isTime = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * Read a `lyrics.json` written by `songbird-lyrics align`, keeping only the fields the room
 * uses. Throws when the shape is wrong, so a broken file never reaches a stage.
 */
export function parseTimedLyrics(value: unknown): TimedLyrics {
	if (typeof value !== 'object' || value === null) throw new Error('lyrics file is not an object');
	const doc = value as { lines?: unknown; source?: unknown; aligner?: unknown };
	if (!Array.isArray(doc.lines)) throw new Error('lyrics file has no lines');
	const lines: TimedLine[] = doc.lines.map((raw, i) => {
		const line = raw as { text?: unknown; section?: unknown; words?: unknown };
		if (!Array.isArray(line.words)) throw new Error(`line ${i + 1} has no words`);
		const words: TimedWord[] = line.words.map((w, j) => {
			const word = w as { text?: unknown; start?: unknown; end?: unknown };
			if (typeof word.text !== 'string' || !isTime(word.start) || !isTime(word.end))
				throw new Error(`line ${i + 1} word ${j + 1} is not a timed word`);
			return { text: word.text, start: word.start, end: word.end };
		});
		const out: TimedLine = { words };
		if (typeof line.text === 'string') out.text = line.text;
		if (typeof line.section === 'string') out.section = line.section;
		return out;
	});
	const out: TimedLyrics = {
		lines,
		source: typeof doc.source === 'string' ? doc.source : 'unknown'
	};
	if (typeof doc.aligner === 'string') out.aligner = doc.aligner;
	return out;
}

/**
 * Why timed lyrics would show wrongly. Empty when they are fine. `duration` is the recording's
 * length in seconds, when known.
 */
export function timedLyricsProblems(lyrics: TimedLyrics, duration?: number): string[] {
	const problems: string[] = [];
	let last = 0;
	lyrics.lines.forEach((line, i) => {
		for (const word of line.words) {
			if (word.end < word.start) problems.push(`line ${i + 1}: "${word.text}" ends before it starts`);
			if (word.start < last - 0.001)
				problems.push(`line ${i + 1}: "${word.text}" starts before the word before it`);
			if (duration !== undefined && word.end > duration + 0.5)
				problems.push(`line ${i + 1}: "${word.text}" ends after the song`);
			last = Math.max(last, word.start);
		}
	});
	return problems;
}

/** Where the singer is at time `t`: the current line and word, or -1 before the first. */
export interface LyricsPosition {
	line: number;
	word: number;
}

/**
 * The line and word being sung at `t` seconds, for the stage highlight: the last word that has
 * started. Between lines it stays on the last word sung until the next line begins.
 */
export function positionAt(lyrics: TimedLyrics, t: number): LyricsPosition {
	let lo = 0;
	let hi = lyrics.lines.length - 1;
	let line = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const first = lyrics.lines[mid].words[0];
		if (first !== undefined && first.start <= t) {
			line = mid;
			lo = mid + 1;
		} else if (first === undefined) {
			// A line with no words: look left of it.
			hi = mid - 1;
		} else {
			hi = mid - 1;
		}
	}
	if (line < 0) return { line: -1, word: -1 };
	const words = lyrics.lines[line].words;
	let word = 0;
	while (word + 1 < words.length && words[word + 1].start <= t) word++;
	return { line, word };
}

/** Whether a cached lyrics file can be reused: it parses and was made with this aligner. */
export function cachedLyricsUsable(cached: TimedLyrics, alignerTag: string): boolean {
	return cached.aligner === alignerTag && timedLyricsProblems(cached).length === 0;
}
