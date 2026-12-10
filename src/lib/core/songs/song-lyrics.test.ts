import { describe, expect, it } from 'vitest';
import { lineAt, lyricsFromLrclib, parseLrc } from './song-lyrics.ts';

// Made-up lines for the demo song "Neon Harbor"; never real lyrics.
const SYNCED = '[00:12.50] Neon lights along the water\n[00:16.00] Boats are humming low\n[00:20.00] \n[00:24.25] Take me down to Neon Harbor';

describe('song page lyrics', () => {
	it('reads LRC line times, keeping a gap for an empty line', () => {
		expect(parseLrc(SYNCED)).toEqual([
			{ at: 12.5, text: 'Neon lights along the water' },
			{ at: 16, text: 'Boats are humming low' },
			{ at: 20, text: '' },
			{ at: 24.25, text: 'Take me down to Neon Harbor' }
		]);
		expect(parseLrc('[01:02][02:03.5]Again')).toEqual([
			{ at: 62, text: 'Again' },
			{ at: 123.5, text: 'Again' }
		]);
	});

	it('prefers timed lyrics, else plain, and none for instrumentals', () => {
		expect(lyricsFromLrclib({ syncedLyrics: SYNCED, plainLyrics: 'x' })?.timed).toBe(true);
		const plain = lyricsFromLrclib({ plainLyrics: '\nOne\n\n\nTwo\n\n' });
		expect(plain).toEqual({ timed: false, sync: 'plain', lines: [{ text: 'One' }, { text: '' }, { text: 'Two' }] });
		expect(lyricsFromLrclib({ instrumental: true, plainLyrics: 'x' })).toBeNull();
		expect(lyricsFromLrclib({ plainLyrics: '  ' })).toBeNull();
		expect(lyricsFromLrclib(null)).toBeNull();
	});

	it('says what LRCLIB has: times for each word, for each line, or words alone', () => {
		expect(lyricsFromLrclib({ syncedLyrics: SYNCED, hasWordSync: true })?.sync).toBe('words');
		expect(lyricsFromLrclib({ syncedLyrics: SYNCED, hasWordSync: false })?.sync).toBe('lines');
		expect(lyricsFromLrclib({ syncedLyrics: SYNCED })?.sync).toBe('lines');
		// Word starts without line times cannot be used, so they do not count.
		expect(lyricsFromLrclib({ plainLyrics: 'One', hasWordSync: true })?.sync).toBe('plain');
	});

	it('finds the line being sung', () => {
		const lyrics = lyricsFromLrclib({ syncedLyrics: SYNCED })!;
		expect(lineAt(lyrics, 5)).toBe(-1);
		expect(lineAt(lyrics, 17)).toBe(1);
		// The gap keeps the line before.
		expect(lineAt(lyrics, 21)).toBe(1);
		expect(lineAt(lyrics, 30)).toBe(3);
		expect(lineAt({ timed: false, sync: 'plain', lines: [{ text: 'a' }] }, 30)).toBe(-1);
	});
});
