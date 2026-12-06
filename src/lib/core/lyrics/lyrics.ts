/**
 * Lyrics as the rest of Songbird uses them: reading what the Rust `songbird-lyrics` binary
 * writes (lyrics/ in this repo), checking timed lyrics before they reach a room, and
 * finding the line and word being sung at a moment for the stage highlight. Pure TypeScript; the
 * binary runs on the rented GPU worker (processor/src/jobs.rs), which sends `lyrics.json`.
 */
import type { SingersCredit, TimedLine, TimedLyrics, TimedWord } from '../ports.ts';

const isTime = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * Read a `lyrics.json` written by `songbird-lyrics align`, keeping only the fields the room
 * uses. Throws when the shape is wrong, so a broken file never reaches a stage.
 */
export function parseTimedLyrics(value: unknown): TimedLyrics {
	if (typeof value !== 'object' || value === null) throw new Error('lyrics file is not an object');
	const doc = value as { lines?: unknown; source?: unknown; aligner?: unknown; singersFrom?: unknown };
	if (!Array.isArray(doc.lines)) throw new Error('lyrics file has no lines');
	const lines: TimedLine[] = doc.lines.map((raw, i) => {
		const line = raw as { text?: unknown; section?: unknown; singers?: unknown; together?: unknown; words?: unknown };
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
		const singers = singerNames(line.singers);
		if (singers) out.singers = singers;
		if (line.together === true && i > 0) out.together = true;
		return out;
	});
	const out: TimedLyrics = {
		lines,
		source: typeof doc.source === 'string' ? doc.source : 'unknown'
	};
	if (typeof doc.aligner === 'string') out.aligner = doc.aligner;
	const credit = singersCredit(doc.singersFrom);
	if (credit) out.singersFrom = credit;
	return out;
}

/** Most singers one line can name, and the longest name kept (our own limits, past any real song). */
const MAX_LINE_SINGERS = 8;
const MAX_NAME = 80;

/** A line's singer names, or undefined when there are none or they are not a list of names. */
function singerNames(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const names = value
		.filter((name): name is string => typeof name === 'string' && name.trim() !== '')
		.map((name) => name.trim().slice(0, MAX_NAME))
		.slice(0, MAX_LINE_SINGERS);
	return names.length ? names : undefined;
}

const isWebLink = (value: unknown): value is string => typeof value === 'string' && /^https:\/\/[^\s"<>]+$/.test(value);

/** The singer credit, kept only with a name and https links, since screens show it as links. */
function singersCredit(value: unknown): SingersCredit | undefined {
	if (typeof value !== 'object' || value === null) return undefined;
	const c = value as Record<string, unknown>;
	if (typeof c.name !== 'string' || !c.name.trim() || !isWebLink(c.url)) return undefined;
	const by = typeof c.by === 'string' ? c.by.trim().slice(0, MAX_NAME) : '';
	return { name: c.name.trim().slice(0, MAX_NAME), url: c.url, by, byUrl: by && isWebLink(c.byUrl) ? c.byUrl : '' };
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

