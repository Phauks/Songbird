import { describe, expect, it } from 'vitest';
import { hostLyrics, LINE_LEAD } from './around.ts';
import type { TimedLyrics } from '../ports.ts';

const line = (start: number, words: string[]) => ({ words: words.map((text, i) => ({ text, start: start + i, end: start + i + 1 })) });
const lyrics: TimedLyrics = { source: 'test', lines: [line(20, ['one', 'two']), line(24, ['three', 'four']), line(40, ['five']), line(42, ['six']), line(44, ['seven'])] };

describe('host lyrics', () => {
	it('marks every line past, now or later, and lights the sung words of the line being sung', () => {
		const all = hostLyrics(lyrics, 24.5);
		expect(all.lines.map((l) => [l.index, l.when])).toEqual([
			[0, 'past'],
			[1, 'now'],
			[2, 'later'],
			[3, 'later'],
			[4, 'later']
		]);
		expect(all.lines[1].words.map((w) => w.progress)).toEqual([0.5, 0]);
		expect(all.lines[0].words.every((w) => w.progress === 0)).toBe(true);
		expect(all.waitSeconds).toBeNull();
	});

	it('keeps a line that is done as the one being sung until the next starts, unless a long wait follows', () => {
		const held = hostLyrics(lyrics, 23);
		expect(held.lines.slice(0, 2).map((l) => l.when)).toEqual(['now', 'later']);
		expect(held.lines[0].words.map((w) => w.progress)).toEqual([1, 1]);
		expect(held.waitSeconds).toBeNull();
		expect(hostLyrics(lyrics, 41.5).lines.slice(2, 4).map((l) => l.when)).toEqual(['now', 'later']);
		expect(hostLyrics(lyrics, 30).lines.slice(1, 3).map((l) => l.when)).toEqual(['past', 'now']);
	});

	it('goes to a second before a tapped line, never before the song starts', () => {
		expect(hostLyrics(lyrics, 0).lines.map((l) => l.at)).toEqual([20, 24, 40, 42, 44].map((start) => start - LINE_LEAD));
		const early: TimedLyrics = { source: 'test', lines: [line(0.4, ['hi'])] };
		expect(hostLyrics(early, 0).lines[0].at).toBe(0);
	});

	it('says how long until singing during an intro or a break', () => {
		expect(hostLyrics(lyrics, 3).waitSeconds).toBe(17);
		expect(hostLyrics(lyrics, 30).waitSeconds).toBe(10);
		expect(hostLyrics(lyrics, 38).waitSeconds).toBeNull();
	});

	it('keeps the last line as the current one after the song, and is empty with no lyrics', () => {
		expect(hostLyrics(lyrics, 100).lines.at(-1)).toMatchObject({ index: 4, when: 'now' });
		expect(hostLyrics(null, 5)).toEqual({ lines: [], waitSeconds: null });
	});
});

describe('host lyrics, two singers at once', () => {
	it('keeps lines sung together in one row, all being sung until the last ends', () => {
		const duet: TimedLyrics = {
			source: 'test',
			lines: [
				{ words: [{ text: 'two', start: 3, end: 6 }] },
				{ words: [{ text: 'over', start: 4, end: 8 }], together: true },
				{ words: [{ text: 'after', start: 9, end: 10 }] }
			]
		};
		const shown = hostLyrics(duet, 7);
		expect(shown.lines.map((l) => [l.when, l.together ?? false])).toEqual([
			['now', false],
			['now', true],
			['later', false]
		]);
		expect(shown.lines[1].words[0].progress).toBeCloseTo(0.75);
	});
});
