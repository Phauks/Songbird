import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRICS_SETTINGS, isWordTiming, parseLyricsSettings, timingFile, upgradeLyricsSettings, WORD_TIMINGS } from './word-timing.ts';

describe('word timing setting', () => {
	it('defaults to Songbird with LRCLIB repairs', () => {
		expect(DEFAULT_LYRICS_SETTINGS.wordTiming).toBe('songbird-lrclib');
		expect(WORD_TIMINGS).toEqual(['songbird-lrclib', 'songbird', 'lrclib-first', 'lrclib-only']);
	});

	it('names the song file each choice is kept in', () => {
		expect(WORD_TIMINGS.map(timingFile)).toEqual(['lyrics.json', 'lyrics-songbird.json', 'lyrics-lrclib-first.json', 'lyrics-lrclib-only.json']);
	});

	it('knows only the four choices', () => {
		for (const choice of WORD_TIMINGS) expect(isWordTiming(choice)).toBe(true);
		expect(isWordTiming('whisper')).toBe(false);
		expect(isWordTiming(2)).toBe(false);
	});

	it('keeps only a valid change', () => {
		expect(parseLyricsSettings({ wordTiming: 'lrclib-only' })).toEqual({ wordTiming: 'lrclib-only' });
		expect(parseLyricsSettings({ wordTiming: 'other', extra: 1 })).toBeNull();
		expect(parseLyricsSettings(null)).toBeNull();
		expect(parseLyricsSettings('lrclib-first')).toBeNull();
	});

	it('puts missing or unknown saved values back to the default', () => {
		expect(upgradeLyricsSettings(undefined)).toEqual({ wordTiming: 'songbird-lrclib' });
		expect(upgradeLyricsSettings({ wordTiming: 'gone' })).toEqual({ wordTiming: 'songbird-lrclib' });
		expect(upgradeLyricsSettings({ wordTiming: 'lrclib-first' })).toEqual({ wordTiming: 'lrclib-first' });
	});
});
