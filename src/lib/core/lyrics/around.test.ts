import { describe, expect, it } from 'vitest';
import { lyricsAround } from './around.ts';
import type { TimedLyrics } from '../ports.ts';

const line = (start: number, words: string[]) => ({ words: words.map((text, i) => ({ text, start: start + i, end: start + i + 1 })) });
const lyrics: TimedLyrics = { source: 'test', lines: [line(20, ['one', 'two']), line(24, ['three', 'four']), line(40, ['five']), line(42, ['six']), line(44, ['seven'])] };

describe('host lyrics', () => {
	it('shows the line just sung, the line being sung with its sung words, and the next ones', () => {
		const around = lyricsAround(lyrics, 24.5);
		expect(around.lines.map((l) => [l.index, l.when])).toEqual([
			[0, 'past'],
			[1, 'now'],
			[2, 'later'],
			[3, 'later'],
			[4, 'later']
		]);
		expect(around.lines[1].words.map((w) => w.progress)).toEqual([0.5, 0]);
		expect(around.waitSeconds).toBeNull();
	});

	it('says how long until singing during an intro or a break', () => {
		expect(lyricsAround(lyrics, 3).waitSeconds).toBe(17);
		expect(lyricsAround(lyrics, 30).waitSeconds).toBe(10);
		expect(lyricsAround(lyrics, 38).waitSeconds).toBeNull();
	});

	it('keeps the last line up after the song, and is empty with no lyrics', () => {
		expect(lyricsAround(lyrics, 100).lines.at(-1)).toMatchObject({ index: 4, when: 'now' });
		expect(lyricsAround(null, 5)).toEqual({ lines: [], waitSeconds: null });
	});
});
