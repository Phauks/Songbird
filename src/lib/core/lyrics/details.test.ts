import { describe, expect, it } from 'vitest';
import { alignerModel, lrclibEntryUrl, lyricsDetails, squeezedWords, timingEstimate, timedSync } from './details.ts';

const line = (starts: number[]) => ({ text: starts.map((_, i) => `w${i}`).join(' '), words: starts.map((s, i) => ({ text: `w${i}`, start: s, end: s + 0.05 })) });

const lyrics = {
	source: 'lrclib+songbird-align',
	aligner: 'audio.cpp@v0.9.7/qwen3-forced-aligner-0.6b@d37d7be5/timing-5',
	lines: [line([1, 1.5, 2, 2.5]), line([5, 5.6, 6.2, 6.8, 7.4, 8, 8.6, 9.2, 9.8, 10.4])],
	report: { placement: 'line-times', line_offset: 1.2, lines: 2, filled_words: 0, word_timed_lines: 2, repaired_lines: 1 }
};
const found = { found: true, instrumental: false, lrclibId: 63721, lrclibDuration: 355, synced: true, lines: [] };

describe('squeezedWords', () => {
	it('marks runs of three or more starts under 0.1 s apart', () => {
		expect(squeezedWords([0, 0.05, 0.1, 1, 1.05])).toEqual([true, true, true, false, false]);
		expect(squeezedWords([0, 0.05, 0.1, 0.12])).toEqual([true, true, true, true]);
		expect(squeezedWords([0, 0.05, 1, 1.05])).toEqual([false, false, false, false]);
	});
});

describe('lyricsDetails', () => {
	it('reads the source, the report and the timing version', () => {
		const d = lyricsDetails(lyrics, found)!;
		expect(d).toMatchObject({ wordsFrom: 'lrclib', lrclibId: 63721, lrclibSeconds: 355, lineTimes: true, placement: 'line-times', lineShift: 1.2 });
		expect(d).toMatchObject({ lines: 2, wordTimedLines: 2, repairedLines: 1, words: 14, squeezed: 0, filled: 0, timingVersion: 5, estimate: 'good' });
	});

	it('reads the word timing choice the song was timed with', () => {
		expect(lyricsDetails({ ...lyrics, report: { ...lyrics.report, words_from: 'lrclib-first' } }, found)!.timedWith).toBe('lrclib-first');
		expect(lyricsDetails({ ...lyrics, report: { ...lyrics.report, words_from: 'other' } }, found)!.timedWith).toBeUndefined();
		expect(lyricsDetails(lyrics, found)!.timedWith).toBeUndefined();
	});

	it('counts squeezed and filled words as shares', () => {
		const d = lyricsDetails({ ...lyrics, lines: [line([1, 1.02, 1.04, 1.06, 3, 4, 5, 6, 7, 8])], report: { ...lyrics.report, filled_words: 1 } }, found)!;
		expect(d.squeezed).toBeCloseTo(0.4);
		expect(d.filled).toBeCloseTo(0.1);
		expect(d.estimate).toBe('rough');
	});

	it('treats lines with no LRCLIB entry as sent by the host', () => {
		const d = lyricsDetails({ lines: lyrics.lines }, null)!;
		expect(d).toMatchObject({ wordsFrom: 'sent', lineTimes: false, wordTimedLines: 0 });
		expect(d.lrclibId).toBeUndefined();
		expect(d.timingVersion).toBeUndefined();
	});

	it('says in one word what LRCLIB had for a timed song', () => {
		expect(timedSync(lyricsDetails(lyrics, found)!)).toBe('words');
		expect(timedSync(lyricsDetails({ ...lyrics, report: { ...lyrics.report, word_timed_lines: 0 } }, found)!)).toBe('lines');
		expect(timedSync({ wordsFrom: 'lrclib', lineTimes: false, wordTimedLines: 0 })).toBe('plain');
		expect(timedSync(lyricsDetails({ lines: lyrics.lines }, null)!)).toBeNull();
	});

	it('returns null without timed lines', () => {
		expect(lyricsDetails(null, found)).toBeNull();
		expect(lyricsDetails({ lines: [] }, found)).toBeNull();
	});
});

describe('timingEstimate', () => {
	it('is rough for spread lines or many squeezed words, fair without line times', () => {
		expect(timingEstimate({ placement: 'line-times', squeezed: 0.02, filled: 0 })).toBe('good');
		expect(timingEstimate({ placement: 'line-times', squeezed: 0.08, filled: 0 })).toBe('fair');
		expect(timingEstimate({ placement: 'transcript', squeezed: 0, filled: 0 })).toBe('fair');
		expect(timingEstimate({ placement: 'spread', squeezed: 0, filled: 0 })).toBe('rough');
		expect(timingEstimate({ placement: 'line-times', squeezed: 0.2, filled: 0 })).toBe('rough');
	});
});

describe('names and links', () => {
	it('shows the model name and the entry address', () => {
		expect(alignerModel('audio.cpp@v0.9.7/qwen3-forced-aligner-0.6b@d37d7be5/timing-5')).toBe('qwen3-forced-aligner-0.6b');
		expect(lrclibEntryUrl(7)).toBe('https://lrclib.net/api/get/7');
	});
});
