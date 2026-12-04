import { describe, expect, it } from 'vitest';
import { baselineOf, fairScore, FAIR_GUESS, melodyDifficulty } from './fair-score.ts';
import { fairInputFor } from './fair-input.ts';

const notes = (midis: number[], length = 0.5) => midis.map((midi, i) => ({ start: i * length, end: (i + 1) * length, midi, long: false }));

describe('song-fair score', () => {
	it('rates a narrow, slow tune easy and a wide, fast, jumpy one hard', () => {
		const easy = melodyDifficulty({ notes: notes([60, 62, 64, 62, 60, 62, 64, 62, 60, 62], 1) })!;
		const hard = melodyDifficulty({ notes: notes([48, 60, 72, 55, 70, 50, 74, 52, 76, 49], 0.2) })!;
		expect(easy).toBeLessThan(0.1);
		expect(hard).toBeGreaterThan(0.8);
		expect(melodyDifficulty({ notes: notes([60, 62]) })).toBeNull();
	});

	it('moves a score by at most the guess limit from the melody alone', () => {
		expect(fairScore(80, { difficulty: 1, past: [], baseline: null })).toBe(80 + FAIR_GUESS);
		expect(fairScore(80, { difficulty: 0, past: [], baseline: null })).toBe(80 - FAIR_GUESS);
		expect(fairScore(80, { difficulty: 0.5, past: [], baseline: null })).toBe(80);
		expect(fairScore(80, { difficulty: null, past: [], baseline: null })).toBe(80);
	});

	it("uses the song's own average once it has enough scores", () => {
		// People average 70 on this song and 80 overall: a 78 here counts as 88.
		expect(fairScore(78, { difficulty: 1, past: [68, 70, 72], baseline: 80 })).toBe(88);
		// On an easy song where people average 90, an 82 counts as 72.
		expect(fairScore(82, { difficulty: 0, past: [88, 90, 92], baseline: 80 })).toBe(72);
	});

	it('stays between 0 and 100 and limits how far history moves it', () => {
		expect(fairScore(98, { difficulty: null, past: [40, 40, 40], baseline: 80 })).toBe(100);
		expect(fairScore(50, { difficulty: null, past: [40, 40, 40], baseline: 80 })).toBe(65);
	});

	it("needs at least five scores to know the room's usual", () => {
		expect(baselineOf([80, 82])).toBeNull();
		expect(baselineOf([70, 80, 90, 80, 80])).toBe(80);
	});
});


describe('song-fair input from past nights', () => {
	it("collects this song's past scores and the room's usual", () => {
		const sung = (key: string, score?: number) => ({ key, singers: ['Ana'], at: 0, score });
		const library = {
			nights: [
				{ id: 'n2', startedAt: 0, lastAt: 0, sung: [sung('isrc:AAA', 70), sung('b', 90), sung('c')] },
				{ id: 'n1', startedAt: 0, lastAt: 0, sung: [sung('isrc:AAA', 72), sung('b', 88), sung('d', 80)] }
			]
		};
		expect(fairInputFor(library, { id: 'deezer:1', isrc: 'aaa' }, 0.4)).toEqual({ difficulty: 0.4, past: [70, 72], baseline: 80 });
	});
});
