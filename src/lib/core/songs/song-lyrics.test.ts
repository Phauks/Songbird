import { describe, expect, it } from 'vitest';
import { bestLrclibHit, lineAt, lyricsFromLrclib, parseLrc } from './song-lyrics.ts';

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
		expect(plain).toEqual({ timed: false, lines: [{ text: 'One' }, { text: '' }, { text: 'Two' }] });
		expect(lyricsFromLrclib({ instrumental: true, plainLyrics: 'x' })).toBeNull();
		expect(lyricsFromLrclib({ plainLyrics: '  ' })).toBeNull();
		expect(lyricsFromLrclib(null)).toBeNull();
	});

	it('picks the search hit by the same artist with the closest length', () => {
		const hits = [
			{ artistName: 'Someone Else', duration: 214, plainLyrics: 'a' },
			{ artistName: 'The Midnight Ferries', duration: 230, plainLyrics: 'b' },
			{ artistName: 'The Midnight Ferries', duration: 216, plainLyrics: 'c' },
			{ artistName: 'The Midnight Ferries', duration: 214 }
		];
		expect(bestLrclibHit(hits, { artist: 'the midnight ferries', duration: 214 })).toBe(hits[2]);
		expect(bestLrclibHit(hits, { artist: 'Nobody', duration: 214 })).toBeNull();
		expect(bestLrclibHit('odd', { artist: 'x', duration: 1 })).toBeNull();
	});

	it('finds the line being sung', () => {
		const lyrics = lyricsFromLrclib({ syncedLyrics: SYNCED })!;
		expect(lineAt(lyrics, 5)).toBe(-1);
		expect(lineAt(lyrics, 17)).toBe(1);
		// The gap keeps the line before.
		expect(lineAt(lyrics, 21)).toBe(1);
		expect(lineAt(lyrics, 30)).toBe(3);
		expect(lineAt({ timed: false, lines: [{ text: 'a' }] }, 30)).toBe(-1);
	});
});
