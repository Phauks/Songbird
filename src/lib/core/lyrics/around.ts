import type { TimedLyrics } from '../ports.ts';
import { wordProgress } from '../stage/look.ts';

/**
 * The host screen's lyrics beside the player (approved player mockup, 2026-12-04; Trevor: "should
 * have lyrics here, not just on the screen"): the line just sung, the one being sung with its
 * sung words lit, and the next few. Simpler than the Soundstage's reading settings on purpose:
 * the host follows along, the singers read the Soundstage.
 */
export interface HostLyricLine {
	index: number;
	/** `past` was just sung, `now` is being sung or comes next, `later` follows it. */
	when: 'past' | 'now' | 'later';
	words: { text: string; progress: number }[];
}

export interface HostLyrics {
	lines: HostLyricLine[];
	/** Seconds until the `now` line starts, when that is a long wait (an intro or a break). */
	waitSeconds: number | null;
}

/** A wait before the next line longer than this shows as "Instrumental · N s". Our own choice. */
export const SHOWN_WAIT = 5;

export function lyricsAround(lyrics: TimedLyrics | null, t: number, after = 3): HostLyrics {
	const lines = lyrics?.lines.filter((line) => line.words.length) ?? [];
	if (!lines.length) return { lines: [], waitSeconds: null };
	const end = (i: number) => lines[i].words[lines[i].words.length - 1].end;
	let now = lines.findIndex((_, i) => end(i) > t);
	if (now === -1) now = lines.length - 1;
	const shown = (i: number, when: HostLyricLine['when']): HostLyricLine => ({
		index: i,
		when,
		words: lines[i].words.map((word) => ({ text: word.text, progress: wordProgress(word.start, word.end, t, false) }))
	});
	const out: HostLyricLine[] = [];
	if (now > 0) out.push(shown(now - 1, 'past'));
	out.push(shown(now, 'now'));
	for (let i = now + 1; i < Math.min(lines.length, now + 1 + after); i++) out.push(shown(i, 'later'));
	const wait = lines[now].words[0].start - t;
	return { lines: out, waitSeconds: wait > SHOWN_WAIT ? wait : null };
}
