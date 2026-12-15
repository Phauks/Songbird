import { describe, expect, it } from 'vitest';
import {
	barsLayout,
	contourLines,
	easeRange,
	FIT,
	LANE_VIEW,
	LANE_VIEW_NARROW,
	laneHasWords,
	laneViewFor,
	laneWords,
	LANE_WORD_MIN_SCALE,
	windowRange,
	foldToward,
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
	it('tells upcoming, current and finished notes apart, with long notes like any other', () => {
		expect(noteLook(notes[0], 0, undefined)).toBe('next');
		expect(noteLook(notes[1], 0, undefined)).toBe('next');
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
		const wide = { before: 2.5, after: 5.5 };
		const lane = barsLayout(melody, 2, range, new Map([[0, 0.9]]), 0, wide);
		expect(lane.map((n) => n.index)).toEqual([0, 1, 2]);
		// The window is 8 s wide from -0.5 s (2.5 s before t = 2), so note 0 starts 1.5 s in.
		expect(lane[0].x).toBeCloseTo(1.5 / 8);
		expect(lane[0].w).toBeCloseTo(0.5 / 8);
		expect(lane[0].look).toBe('hit');
		expect(lane[1].look).toBe('now');
		expect(lane[2].y).toBeCloseTo(pitchY(67, range));
		expect(playheadX(wide)).toBeCloseTo(2.5 / 8);
		// The usual lane shows 4 s with the playhead at the same share.
		expect(LANE_VIEW.before + LANE_VIEW.after).toBe(4);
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
});

describe('option E, the meter', () => {
	it('reads in tune, a touch off and well off', () => {
		expect(meterReading(60.2, 60, true, 50)).toMatchObject({ word: 'in-tune', inTune: true });
		expect(meterReading(60.8, 60, true, 50).word).toBe('touch-high');
		expect(meterReading(61.5, 60, true, 50).word).toBe('too-high');
		expect(meterReading(59.3, 60, true, 50).word).toBe('touch-low');
		expect(meterReading(48, 60, true, 50).word).toBe('in-tune');
		expect(meterReading(48, 60, false, 50).position).toBe(-1);
	});
});

describe('lane fitted to the notes near the playhead', () => {
	const song: MelodyNote[] = [
		{ start: 1, end: 2, midi: 60, long: false },
		{ start: 2, end: 3, midi: 62, long: false },
		{ start: 30, end: 31, midi: 76, long: false },
		{ start: 31, end: 32, midi: 79, long: false }
	];
	const m = { notes: song, tuningCents: 0 };

	it('fits the phrase on screen, not the whole song', () => {
		const r = windowRange(m, 1.5);
		expect(r.high - r.low).toBe(FIT.minSpan);
		expect(r.low).toBeLessThan(60);
		expect(r.high).toBeGreaterThan(62);
		expect(r.high).toBeLessThan(76);
		const later = windowRange(m, 30.5);
		expect(later.low).toBeGreaterThan(62);
		expect(later.high).toBeGreaterThan(79);
	});

	it('fits the next phrase during a break, and follows key change', () => {
		const r = windowRange(m, 20);
		expect(r.low).toBeGreaterThan(62);
		const up = windowRange(m, 1.5, 3);
		expect(up.low).toBeCloseTo(windowRange(m, 1.5).low + 3);
	});

	it('leaves a stray note in the wrong octave out of the fit', () => {
		const stray = { notes: [...song.slice(0, 2), { start: 2.5, end: 2.6, midi: 74, long: false }].sort((a, b) => a.start - b.start), tuningCents: 0 };
		expect(windowRange(stray, 1.5).high).toBeLessThan(74);
	});

	it('eases toward a new range, and jumps after a seek', () => {
		const a = { low: 50, high: 62 };
		const b = { low: 60, high: 72 };
		const step = easeRange(a, b, 1 / 60);
		expect(step.low).toBeGreaterThan(50);
		expect(step.low).toBeLessThan(51);
		expect(easeRange(a, b, 0)).toEqual(a);
		expect(easeRange(a, b, -3)).toEqual(b);
		expect(easeRange(a, b, 5)).toEqual(b);
	});

	it('stops easing once the range is close enough, and then stays the same object', () => {
		const target = { low: 50, high: 70 };
		const near = { low: 50.005, high: 69.996 };
		expect(easeRange(near, target, 1 / 60)).toBe(target);
		const settled = { low: 50, high: 70 };
		expect(easeRange(settled, { low: 50, high: 70 }, 1 / 60)).toBe(settled);
		let range = { low: 40, high: 60 };
		for (let i = 0; i < 600; i++) range = easeRange(range, target, 1 / 60);
		expect(range).toBe(target);
	});

	it('shows fewer seconds on a narrow lane', () => {
		expect(laneViewFor(390)).toEqual(LANE_VIEW_NARROW);
		expect(laneViewFor(1800)).toEqual(LANE_VIEW);
		expect(laneViewFor(0)).toEqual(LANE_VIEW);
	});
});

describe('words under the bars', () => {
	const lyrics = {
		source: 'test',
		lines: [
			{
				words: [
					{ text: 'oh', start: 1, end: 1.2 },
					{ text: 'my', start: 1.2, end: 1.4 },
					{ text: 'darling', start: 1.4, end: 2.5 },
					{ text: 'later', start: 40, end: 41 }
				]
			}
		]
	};

	it('places words in the window at their time, with past, now and next', () => {
		const words = laneWords(lyrics, 1.3, 0.001);
		expect(words.map((w) => w.text)).toEqual(['oh', 'my', 'darling']);
		expect(words.map((w) => w.state)).toEqual(['past', 'now', 'next']);
		const from = 1.3 - LANE_VIEW.before;
		expect(words[0].x).toBeCloseTo((1 - from) / (LANE_VIEW.before + LANE_VIEW.after));
		expect(words.map((w) => w.key)).toEqual([0, 1, 2]);
	});

	it('puts every word at its own time, even after a long word', () => {
		const words = laneWords(lyrics, 1.3, 0.02);
		const span = LANE_VIEW.before + LANE_VIEW.after;
		const from = 1.3 - LANE_VIEW.before;
		expect(words.map((w) => w.x)).toEqual([1, 1.2, 1.4].map((s) => (s - from) / span));
		expect(words.every((w) => w.x >= 0)).toBe(true);
	});

	it('makes a crowded word smaller, down to a floor, and cuts it where the next word starts', () => {
		// At 0.02 of a 4 s lane a letter takes 0.08 s: "oh " needs 0.24 s and has 0.2 s.
		const roomy = laneWords(lyrics, 1.3, 0.02);
		expect(roomy[0].scale).toBeCloseTo(0.2 / 0.24);
		expect(roomy[0].room).toBeNull();
		expect(roomy[2].scale).toBe(1);
		// At 0.03 "oh " needs 0.36 s: even at the smallest size it runs into "my", so it is cut there.
		const tight = laneWords(lyrics, 1.3, 0.03);
		expect(tight[0].scale).toBe(LANE_WORD_MIN_SCALE);
		expect(tight[0].room).toBeCloseTo(0.2 / (LANE_VIEW.before + LANE_VIEW.after));
		expect(laneWords(lyrics, 1.3, 0.001).every((w) => w.scale === 1 && w.room === null)).toBe(true);
	});

	it('never moves upcoming words when earlier words leave the lane', () => {
		const at = (t: number) => new Map(laneWords(lyrics, t, 0.02).map((w) => [w.key, w.x + t / (LANE_VIEW.before + LANE_VIEW.after)]));
		const before = at(1.3);
		const later = at(2.6);
		expect(later.has(0)).toBe(false);
		expect(later.size).toBeGreaterThan(0);
		for (const [key, x] of later) expect(x).toBeCloseTo(before.get(key) ?? x);
	});

	it('has no row for words on a narrow lane', () => {
		expect(laneHasWords(360)).toBe(false);
		expect(laneHasWords(1300)).toBe(true);
		expect(laneHasWords(0)).toBe(true);
	});

	it('shows nothing without timed lyrics', () => {
		expect(laneWords(null, 1, 0.01)).toEqual([]);
	});
});
