import { describe, expect, it } from 'vitest';
import {
	DEFAULT_TRIM,
	countInBeats,
	crossfadeFor,
	cut,
	endEarly,
	fullPlan,
	gapAt,
	gapsOf,
	landingBefore,
	linesFromLyrics,
	planEnd,
	planPlayback,
	playedLength,
	playedTimeAt,
	rangesFor,
	skip,
	songTimeAt,
	type SongMap
} from './trim.ts';

// A made-up song at 120 beats a minute in 4/4: a beat every 0.5 s, a bar every 2 s.
const beats = Array.from({ length: 200 }, (_, i) => i * 0.5);
const downbeats = beats.filter((_, i) => i % 4 === 0);
const song: SongMap = {
	duration: 100,
	beats,
	downbeats,
	lines: [
		{ from: 24, to: 30 },
		{ from: 31, to: 37 },
		{ from: 60, to: 66 },
		{ from: 66.5, to: 72 }
	]
};
const noBeats: SongMap = { ...song, beats: [], downbeats: [] };

describe('finding gaps', () => {
	it('finds the intro, a long break and the ending', () => {
		expect(gapsOf(song, 15)).toEqual([
			{ kind: 'intro', from: 0, to: 24, next: 0 },
			{ kind: 'break', from: 37, to: 60, next: 2 },
			{ kind: 'outro', from: 72, to: 100, next: null }
		]);
	});

	it('ignores short pauses between lines', () => {
		expect(gapsOf(song, 4).map((g) => g.kind)).toEqual(['intro', 'break', 'outro']);
		expect(gapsOf({ ...song, lines: [] }, 4)).toEqual([]);
	});

	it('says how long is left in a gap', () => {
		expect(gapAt(song, 50, 4)).toMatchObject({ kind: 'break', remaining: 10, next: 2 });
		expect(gapAt(song, 26, 4)).toBeNull();
	});
});

describe('where cuts land', () => {
	it('lands 2 bars before the line', () => {
		expect(landingBefore(song, 0)).toBe(20);
		expect(landingBefore(song, 2)).toBe(56);
	});

	it('counts a pickup line from the bar it starts in', () => {
		const pickup = { ...song, lines: [{ from: 61, to: 66 }] };
		expect(landingBefore(pickup, 0)).toBe(56);
	});

	it('never lands before the previous line ends', () => {
		const close = { ...song, lines: [{ from: 24, to: 30 }, { from: 33, to: 36 }] };
		expect(landingBefore(close, 1)).toBe(30);
	});

	it('keeps 4 seconds without bar lines', () => {
		expect(landingBefore(noBeats, 0)).toBe(20);
	});
});

describe('the play plan', () => {
	it('crossfades over one beat, or a plain fade without beats', () => {
		expect(crossfadeFor(song)).toBe(0.5);
		expect(crossfadeFor(noBeats)).toBe(1.5);
	});

	it('plays everything with every trim off', () => {
		const off = { ...DEFAULT_TRIM, outroFade: false };
		expect(planPlayback(song, off)).toEqual(fullPlan(song));
	});

	it('with buttons only, just fades the long ending 2 bars after the last line', () => {
		const plan = planPlayback(song, DEFAULT_TRIM);
		expect(plan.segments).toEqual([{ from: 0, to: 78 }]);
		expect(plan.fadeOut).toBe(2);
	});

	it('skips the intro and trims the break automatically when asked', () => {
		const plan = planPlayback(song, { ...DEFAULT_TRIM, intro: 'auto', breaks: 'auto' });
		expect(plan.segments).toEqual([
			{ from: 20, to: 38 },
			{ from: 56, to: 78 }
		]);
		expect(playedLength(plan)).toBeCloseTo(39.5);
		expect(planEnd(plan)).toBe(78);
		expect(rangesFor(plan)).toEqual(plan.segments);
	});

	it('maps played time to original song time and back', () => {
		const plan = planPlayback(song, { ...DEFAULT_TRIM, intro: 'auto', breaks: 'auto' });
		expect(songTimeAt(plan, 0)).toBe(20);
		expect(songTimeAt(plan, 17.7)).toBeCloseTo(37.7);
		expect(songTimeAt(plan, 17.75)).toBeCloseTo(56.25);
		expect(songTimeAt(plan, 1000)).toBe(78);
		expect(playedTimeAt(plan, 20)).toBe(0);
		expect(playedTimeAt(plan, 56.25)).toBeCloseTo(17.75);
		expect(playedTimeAt(plan, 45)).toBeNull();
	});

	it('drops pieces shorter than the crossfade', () => {
		const plan = cut(fullPlan(song), { from: 0.3, to: 50 });
		expect(plan.segments).toEqual([{ from: 50, to: 100 }]);
	});
});

describe('live presses', () => {
	it('Skip intro leaves on the next bar line and lands 2 bars before singing', () => {
		const result = skip(song, fullPlan(song), 10, 15);
		expect(result?.kind).toBe('intro');
		expect(result?.plan.segments).toEqual([
			{ from: 0, to: 12 },
			{ from: 20, to: 100 }
		]);
	});

	it('Skip break works the same way in a break', () => {
		const result = skip(song, fullPlan(song), 40, 15);
		expect(result?.kind).toBe('break');
		expect(result?.plan.segments).toEqual([
			{ from: 0, to: 42 },
			{ from: 56, to: 100 }
		]);
	});

	it('does nothing while singing, in the ending, or when too little is left', () => {
		expect(skip(song, fullPlan(song), 26, 15)).toBeNull();
		expect(skip(song, fullPlan(song), 80, 15)).toBeNull();
		expect(skip(song, fullPlan(song), 18, 15)).toBeNull();
	});

	it('End after this line fades out on the bar after the line', () => {
		const plan = endEarly(song, fullPlan(song), 32, 'after-line');
		expect(plan.segments).toEqual([{ from: 0, to: 40 }]);
		expect(plan.fadeOut).toBe(2);
	});

	it('Fade out now fades out at once', () => {
		expect(planEnd(endEarly(song, fullPlan(song), 32, 'now'))).toBeCloseTo(34.25);
		expect(planEnd(endEarly(song, fullPlan(song), 90, 'after-line'))).toBeCloseTo(92.25);
	});
});

describe('count-in and lyrics', () => {
	it('counts in on the last 4 beats', () => {
		expect(countInBeats(song, 24)).toEqual([22, 22.5, 23, 23.5]);
	});

	it('spreads the count over 2 seconds without beats', () => {
		expect(countInBeats(noBeats, 24, 4)).toEqual([22, 22.5, 23, 23.5]);
	});

	it('turns lyric timings into lines', () => {
		const lines = linesFromLyrics([
			{ words: [{ start: 5, end: 5.5 }, { start: 5.6, end: 6 }] },
			{ words: [] },
			{ words: [{ start: 1, end: 2 }] }
		]);
		expect(lines).toEqual([
			{ from: 1, to: 2 },
			{ from: 5, to: 6 }
		]);
	});
});
