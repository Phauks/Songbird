/**
 * The host's Word timing setting (Trevor, 2026-12-07: "allow user to choose what lyric aligner to
 * use"): where each word's start comes from (lyrics/src/pipeline.rs `WordSource`). Every choice
 * moves LRCLIB's times onto the recording by the measured shift. Song prep on the rented GPU times
 * the lyrics with all four at once, from one run of the aligner, and the room serves the host's
 * choice, so a change reaches songs already prepared (Trevor, 2026-12-07: "can't we just have them
 * all generate at the same time, so they can be changed on demand?"; see `timingFile`).
 *
 * - `songbird-lrclib`: Songbird's aligner, with LRCLIB's word starts on the lines it squeezes. The
 *   default, because it measured best in the blind listening test on popular songs (docs/lyrics.md,
 *   "Sixth round": LRCLIB better on all 11 decided squeezed lines).
 * - `songbird`: Songbird's aligner alone.
 * - `lrclib-first`: LRCLIB's word starts on every line that has them, Songbird's on the rest. On
 *   lines Songbird did not squeeze the test found the two about even (15 lines to 12).
 * - `lrclib-only`: no aligner; lines without LRCLIB word starts are spread over their singing.
 */

export const WORD_TIMINGS = ['songbird-lrclib', 'songbird', 'lrclib-first', 'lrclib-only'] as const;
export type WordTiming = (typeof WORD_TIMINGS)[number];

export const DEFAULT_WORD_TIMING: WordTiming = 'songbird-lrclib';

export function isWordTiming(value: unknown): value is WordTiming {
	return typeof value === 'string' && (WORD_TIMINGS as readonly string[]).includes(value);
}

/**
 * The song file that holds the lyrics timed with `choice`, beside the song's stems: `lyrics.json`
 * for the default, else `lyrics-<choice>.json` (`songbird-lyrics align --every-choice`).
 */
export function timingFile(choice: WordTiming): string {
	return choice === DEFAULT_WORD_TIMING ? 'lyrics.json' : `lyrics-${choice}.json`;
}

/** The host's lyrics settings, kept with the host from room to room (relay/src/lyrics-settings.ts). */
export interface LyricsSettings {
	wordTiming: WordTiming;
}

export const DEFAULT_LYRICS_SETTINGS: LyricsSettings = { wordTiming: DEFAULT_WORD_TIMING };

/** A change the host page sent, keeping only what is valid; null when nothing is. */
export function parseLyricsSettings(input: unknown): Partial<LyricsSettings> | null {
	if (!input || typeof input !== 'object') return null;
	const raw = input as Record<string, unknown>;
	return isWordTiming(raw.wordTiming) ? { wordTiming: raw.wordTiming } : null;
}

/** Saved settings with anything missing or no longer valid put back to the default. */
export function upgradeLyricsSettings(saved: unknown): LyricsSettings {
	return { ...DEFAULT_LYRICS_SETTINGS, ...parseLyricsSettings(saved) };
}
