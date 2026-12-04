import { describe, expect, it } from 'vitest';
import {
	cachedLyricsUsable,
	lrclibArgs,
	lyricsTextFromFetch,
	parseTimedLyrics,
	positionAt,
	timedLyricsProblems
} from './lyrics.ts';
import type { TimedLyrics } from '../ports.ts';
import type { Song } from '../songs/songs.ts';

const song: Song = {
	id: 's1',
	title: 'Neon Harbor',
	artist: 'The Midnight Ferries',
	album: 'Lights',
	duration: 214.4,
	colors: ['#000', '#fff']
};

const timed: TimedLyrics = {
	source: 'lrclib:1+songbird-align',
	aligner: 'audio.cpp@v0.9.7/qwen3-forced-aligner-0.6b@d37d7be5',
	lines: [
		{ text: 'Hello there', words: [{ text: 'Hello', start: 10, end: 10.4 }, { text: 'there', start: 10.5, end: 11 }] },
		{ text: 'Again', words: [{ text: 'Again', start: 14, end: 15 }] }
	]
};

describe('lrclibArgs', () => {
	it('sends title, artist, album and the rounded catalogue length', () => {
		expect(lrclibArgs(song)).toEqual([
			'fetch', '--title', 'Neon Harbor', '--artist', 'The Midnight Ferries',
			'--album', 'Lights', '--duration', '214'
		]);
	});
});

describe('lyricsTextFromFetch', () => {
	it('keeps synced lines and their sections', () => {
		const text = lyricsTextFromFetch({
			event: 'done', found: true, instrumental: false, lrclibId: 7, synced: true, language: 'English',
			lines: [
				{ text: 'One', start: 1, end: 2, section: 'Chorus' },
				{ text: '  ', start: 2 },
				{ text: 'Two', start: 3, end: null, section: null }
			]
		});
		expect(text).toEqual({
			lines: [{ text: 'One', start: 1, end: 2, section: 'Chorus' }, { text: 'Two', start: 3 }],
			synced: true,
			instrumental: false,
			language: 'English',
			source: 'lrclib:7'
		});
	});

	it('marks plain text unsynced, instrumentals as instrumental, and nothing as null', () => {
		expect(lyricsTextFromFetch({ event: 'done', found: true, lrclibId: 1, lines: [{ text: 'a' }] })?.synced).toBe(false);
		expect(lyricsTextFromFetch({ event: 'done', found: true, instrumental: true, lrclibId: 2 })?.instrumental).toBe(true);
		expect(lyricsTextFromFetch({ event: 'done', found: false })).toBeNull();
	});
});

describe('parseTimedLyrics', () => {
	it('reads what the aligner writes and drops extra fields', () => {
		const parsed = parseTimedLyrics({ ...timed, language: 'English', report: { spans: 3 } });
		expect(parsed).toEqual(timed);
	});

	it('refuses a broken file', () => {
		expect(() => parseTimedLyrics({ lines: [{ words: [{ text: 'x', start: 'soon', end: 1 }] }] })).toThrow(/not a timed word/);
		expect(() => parseTimedLyrics(null)).toThrow();
	});
});

describe('timedLyricsProblems', () => {
	it('passes good lyrics', () => {
		expect(timedLyricsProblems(timed, 200)).toEqual([]);
	});

	it('finds words out of order, backwards or past the end', () => {
		const bad: TimedLyrics = {
			source: 'x',
			lines: [{ words: [{ text: 'b', start: 5, end: 4 }, { text: 'a', start: 3, end: 3.5 }, { text: 'c', start: 9, end: 30 }] }]
		};
		expect(timedLyricsProblems(bad, 10)).toEqual([
			'line 1: "b" ends before it starts',
			'line 1: "a" starts before the word before it',
			'line 1: "c" ends after the song'
		]);
	});
});

describe('positionAt', () => {
	it('follows the singer word by word', () => {
		expect(positionAt(timed, 0)).toEqual({ line: -1, word: -1 });
		expect(positionAt(timed, 10.1)).toEqual({ line: 0, word: 0 });
		expect(positionAt(timed, 10.6)).toEqual({ line: 0, word: 1 });
		expect(positionAt(timed, 12)).toEqual({ line: 0, word: 1 });
		expect(positionAt(timed, 14)).toEqual({ line: 1, word: 0 });
		expect(positionAt(timed, 999)).toEqual({ line: 1, word: 0 });
	});
});

describe('cachedLyricsUsable', () => {
	it('reuses only lyrics made by the same aligner', () => {
		expect(cachedLyricsUsable(timed, timed.aligner!)).toBe(true);
		expect(cachedLyricsUsable(timed, 'audio.cpp@v0.9.8/other@12345678')).toBe(false);
	});
});
