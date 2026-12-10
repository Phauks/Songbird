import { BREAK_GAP, BREAK_LEAD } from '../playback/trim.ts';
import type { TimedLyrics } from '../ports.ts';
import { wordProgress } from '../stage/look.ts';

/**
 * The host screen's lyrics beside the player (approved player mockup, 2026-12-04; Trevor: "should
 * have lyrics here, not just on the screen"). Every line of the song, so the host can scroll
 * through them and tap one to go there (Trevor, 2026-12-05: "allow scrolling through full lyrics
 * ... click a lyric to go to that part of the song"). Simpler than the Soundstage's reading
 * settings on purpose: the host follows along, the singers read the Soundstage.
 */
export interface HostLyricLine {
	index: number;
	/** `past` was sung, `now` is being sung or comes next, `later` follows it. */
	when: 'past' | 'now' | 'later';
	/** The song time tapping the line goes to. */
	at: number;
	/** Only the `now` line's words have progress; the rest are 0. */
	words: { text: string; progress: number }[];
	/** Sung over the line before it by another singer: shown in one row with it. */
	together?: boolean;
}

export interface HostLyrics {
	lines: HostLyricLine[];
	/** Seconds until the `now` line starts, during an intro or a break (trim.ts BREAK_GAP), until shortly before the line. */
	waitSeconds: number | null;
}

/** Seconds before a line's first word that tapping the line goes to, so the singer can come in. Our own choice. */
export const LINE_LEAD = 1;

export function hostLyrics(lyrics: TimedLyrics | null, t: number): HostLyrics {
	const lines = lyrics?.lines.filter((line) => line.words.length) ?? [];
	if (!lines.length) return { lines: [], waitSeconds: null };
	const end = (i: number) => lines[i].words[lines[i].words.length - 1].end;
	let now = lines.findIndex((_, i) => end(i) > t);
	if (now === -1) now = lines.length - 1;
	// A line that is done stays "now" until the next one starts (Trevor, 2026-12-07: "once a line of
	// lyrics is done, we shouldn't move on until the next lyrics start"), unless the gap is a break
	// (trim.ts BREAK_GAP, the same as on the Soundstage), shown as "Instrumental · N s" on the line to come.
	const gapBefore = (i: number) => lines[i].words[0].start - (i > 0 ? end(i - 1) : 0);
	if (now > 0 && end(now - 1) <= t && lines[now].words[0].start > t && gapBefore(now) < BREAK_GAP) now--;
	// Lines sung together by two singers are all "now" until the last of them ends.
	let from = now;
	while (from > 0 && lines[from].together) from--;
	let to = now;
	while (lines[to + 1]?.together) to++;
	const wait = lines[from].words[0].start - t;
	const when = (i: number): HostLyricLine['when'] => (i < from ? 'past' : i <= to ? 'now' : 'later');
	return {
		lines: lines.map((line, i) => ({
			index: i,
			when: when(i),
			at: Math.max(0, line.words[0].start - LINE_LEAD),
			words: line.words.map((word) => ({ text: word.text, progress: when(i) === 'now' ? wordProgress(word.start, word.end, t, false) : 0 })),
			...(line.together && i > 0 ? { together: true } : {})
		})),
		waitSeconds: wait > BREAK_LEAD && gapBefore(from) >= BREAK_GAP ? wait : null
	};
}
