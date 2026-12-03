import { describe, expect, it } from 'vitest';
import {
	barsLayout,
	contourLines,
	foldToward,
	goldAhead,
	laneRange,
	meterReading,
	nextBreak,
	noteLook,
	phraseAt,
	phraseLayout,
	phrases,
	pitchY,
	playheadX,
	traceLines,
	wordPitches
} from './lane.ts';
import type { MelodyNote } from './melody.ts';

const notes: MelodyNote[] = [
	{ start: 1, end: 1.5, midi: 60, long: false },
	{ start: 1.5, end: 3, midi: 64, long: true },
	{ start: 4, end: 4.4, midi: 67, long: false },
	{ start: 20, end: 20.5, midi: 62, long: false }
];
const melody = { notes, tuningCents: 0, hopSeconds: 0.01, contour: [] as number[] };

describe('lane range and heights', () => {
	it('pads the song range and keeps it at least 18 semitones tall', () => {
		const r = laneRange(melody);
		expect(r.high - r.low).toBe(18);
		expect(r.low).toBeLessThan(60);
		expect(r.high).toBeGreaterThan(67);
		expect(laneRange({ notes: [], tuningCents: 0 })).toEqual({ low: 55, high: 79 });
	});

	it('follows tuning and key change', () => {
		const r = laneRange(melody, 2);
		expect(r.low).toBeCloseTo(laneRange(melody).low + 2);
	});

	it('puts high notes at the top and clamps', () => {
		const r = { low: 50, high: 70 };
		expect(pitchY(70, r)).toBe(0);
		expect(pitchY(50, r)).toBe(1);
		expect(pitchY(60, r)).toBe(0.5);
		expect(pitchY(90, r)).toBe(0);
	});

	it('folds a sung pitch by octaves toward the note', () => {
		expect(foldToward(48.2, 60)).toBeCloseTo(60.2);
		expect(foldToward(61, 60)).toBe(61);
	});
});

describe('note looks', () => {
	it('tells upcoming, gold, current and finished notes apart', () => {
		expect(noteLook(notes[0], 0, undefined)).toBe('next');
		expect(noteLook(notes[1], 0, undefined)).toBe('gold');
		expect(noteLook(notes[0], 1.2, 0.5)).toBe('now');
		expect(noteLook(notes[0], 2, 0.9)).toBe('hit');
		expect(noteLook(notes[0], 2, 0.4)).toBe('part');
		expect(noteLook(notes[0], 2, 0.1)).toBe('miss');
		expect(noteLook(notes[0], 2, undefined)).toBe('past');
	});
});

describe('option A, scrolling bars', () => {
	it('shows the notes in the window, placed by time and pitch', () => {
		const range = { low: 55, high: 73 };
		const lane = barsLayout(melody, 2, range, new Map([[0, 0.9]]));
		expect(lane.map((n) => n.index)).toEqual([0, 1, 2]);
		// The window is 8 s wide from -0.5 s (2.5 s before t = 2), so note 0 starts 1.5 s in.
		expect(lane[0].x).toBeCloseTo(1.5 / 8);
		expect(lane[0].w).toBeCloseTo(0.5 / 8);
		expect(lane[0].look).toBe('hit');
		expect(lane[1].look).toBe('now');
		expect(lane[2].y).toBeCloseTo(pitchY(67, range));
		expect(playheadX()).toBeCloseTo(2.5 / 8);
	});
});

describe('options B and C, one line at a time', () => {
	it('groups notes at pauses when there are no lyrics', () => {
		const list = phrases(melody);
		expect(list.map((p) => [p.first, p.last])).toEqual([
			[0, 2],
			[2, 3],
			[3, 4]
		]);
		expect(phraseAt(list, 0)).toBe(0);
		expect(phraseAt(list, 3.5)).toBe(1);
		expect(phraseAt(list, 30)).toBe(-1);
	});

	it('uses lyric lines when there are some, and gives each word its note', () => {
		const lyrics = {
			source: 'test',
			lines: [
				{
					words: [
						{ text: 'hel', start: 1, end: 1.5 },
						{ text: 'lo', start: 1.5, end: 3 }
					]
				},
				{ words: [{ text: 'spoken', start: 10, end: 11 }] }
			]
		};
		const list = phrases(melody, lyrics);
		expect(list[0]).toMatchObject({ start: 1, end: 3, first: 0, last: 2 });
		expect(list[1].first).toBe(list[1].last);
		expect(wordPitches(list[0].words, melody)).toEqual([60, 64]);
		expect(wordPitches(list[1].words, melody)).toEqual([null]);
	});

	it('spreads a phrase across the lane and moves the playhead through it', () => {
		const [first] = phrases(melody);
		const range = laneRange(melody);
		const before = phraseLayout(melody, first, 0, range);
		expect(before.startsIn).toBe(1);
		expect(before.playhead).toBe(0);
		const during = phraseLayout(melody, first, 2, range);
		expect(during.notes[0].x).toBeGreaterThan(0);
		expect(during.notes[1].x + during.notes[1].w).toBeLessThan(1);
		expect(during.playhead).toBeGreaterThan(0.4);
		expect(during.playhead).toBeLessThan(0.7);
	});
});

describe('option D, the real line', () => {
	it('draws the contour and breaks it where nobody sings', () => {
		const contour = [0, 6000, 6010, 6020, 0, 0, 6400, 6400, 6400];
		const lines = contourLines({ contour, hopSeconds: 0.1 }, 0, 0.9, { low: 55, high: 73 });
		expect(lines.length).toBe(2);
		expect(lines[0].length).toBe(3);
		expect(lines[0][0][0]).toBeCloseTo(0.1 / 0.9);
	});

	it('draws the singer folded toward the note, broken at silences', () => {
		const points = [
			{ t: 1.0, midi: 48 },
			{ t: 1.01, midi: 48.1 },
			{ t: 1.02, midi: null },
			{ t: 1.03, midi: 60 },
			{ t: 1.04, midi: 60 }
		];
		const range = { low: 50, high: 70 };
		const folded = traceLines(points, melody, 0, 2, range, true);
		expect(folded.length).toBe(2);
		expect(folded[0][0][1]).toBeCloseTo(pitchY(60, range));
		const raw = traceLines(points, melody, 0, 2, range, false);
		expect(raw[0][0][1]).toBe(1);
	});

	it('finds the next break in the singing', () => {
		expect(nextBreak(notes, 5)).toEqual({ startsIn: 0, length: 15 });
		expect(nextBreak(notes, 0)).toEqual({ startsIn: 4.4, length: 15.6 });
		expect(nextBreak(notes, 21)).toBeNull();
	});

	it('warns of a gold note coming up', () => {
		expect(goldAhead(notes, 0)).toBe(true);
		expect(goldAhead(notes, 2)).toBe(false);
	});
});

describe('option E, the meter', () => {
	it('reads in tune, a touch off and well off', () => {
		expect(meterReading(60.2, 60, true, 50)).toMatchObject({ word: 'In tune', inTune: true });
		expect(meterReading(60.8, 60, true, 50).word).toBe('A touch high');
		expect(meterReading(61.5, 60, true, 50).word).toBe('Too high');
		expect(meterReading(59.3, 60, true, 50).word).toBe('A touch low');
		expect(meterReading(48, 60, true, 50).word).toBe('In tune');
		expect(meterReading(48, 60, false, 50).position).toBe(-1);
	});
});
