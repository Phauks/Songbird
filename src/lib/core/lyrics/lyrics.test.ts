import { describe, expect, it } from 'vitest';
import {
	parseTimedLyrics,
	positionAt,
	timedLyricsProblems
} from './lyrics.ts';
import type { TimedLyrics } from '../ports.ts';

const timed: TimedLyrics = {
	source: 'lrclib:1+songbird-align',
	aligner: 'audio.cpp@v0.9.7/qwen3-forced-aligner-0.6b@d37d7be5',
	lines: [
		{ text: 'Hello there', words: [{ text: 'Hello', start: 10, end: 10.4 }, { text: 'there', start: 10.5, end: 11 }] },
		{ text: 'Again', words: [{ text: 'Again', start: 14, end: 15 }] }
	]
};

describe('parseTimedLyrics', () => {
	it('reads what the aligner writes and drops extra fields', () => {
		const parsed = parseTimedLyrics({ ...timed, language: 'English', report: { spans: 3 } });
		expect(parsed).toEqual(timed);
	});

	it('keeps who sings each line and the credit for it, with https links only', () => {
		const credit = { name: 'Unison', url: 'https://unison.betterlyrics.org/song/e__Pp4FxsjU', by: 'rppl3', byUrl: 'https://unison.betterlyrics.org/curator/46fa' };
		const parsed = parseTimedLyrics({
			...timed,
			lines: [{ ...timed.lines[0], singers: ['John Travolta', 7, ' '] }, timed.lines[1]],
			singersFrom: credit
		});
		expect(parsed.lines[0].singers).toEqual(['John Travolta']);
		expect(parsed.lines[1].singers).toBeUndefined();
		const over = parseTimedLyrics({ ...timed, lines: [{ ...timed.lines[0], together: true }, { ...timed.lines[1], together: true }] });
		// The first line has nothing before it to be sung over.
		expect(over.lines.map((l) => l.together)).toEqual([undefined, true]);
		expect(parsed.singersFrom).toEqual(credit);
		expect(parseTimedLyrics({ ...timed, singersFrom: { ...credit, url: 'javascript:alert(1)' } }).singersFrom).toBeUndefined();
		expect(parseTimedLyrics({ ...timed, singersFrom: { ...credit, byUrl: 'http://x' } }).singersFrom?.byUrl).toBe('');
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
