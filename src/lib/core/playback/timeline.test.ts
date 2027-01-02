import { describe, expect, it } from 'vitest';
import { songTimeOnBar, timelineParts } from './timeline.ts';
import type { SongMap } from './trim.ts';

const map = (lines: [number, number][]): SongMap => ({ duration: 200, lines: lines.map(([from, to]) => ({ from, to })), beats: [], downbeats: [] });

describe('song timeline', () => {
	it('cuts the song into sung parts and the intro, breaks and outro', () => {
		const parts = timelineParts(map([[18, 60], [62, 95], [112, 180]]), 200);
		expect(parts.map((p) => [p.kind, p.from, p.to])).toEqual([
			['intro', 0, 18],
			['sung', 18, 95],
			['break', 95, 112],
			['sung', 112, 180],
			['outro', 180, 200]
		]);
	});

	it('is one sung part with no lyrics, and nothing with no length', () => {
		expect(timelineParts(null, 120)).toEqual([{ kind: 'sung', from: 0, to: 120 }]);
		expect(timelineParts(map([]), 120)).toEqual([{ kind: 'sung', from: 0, to: 120 }]);
		expect(timelineParts(null, 0)).toEqual([]);
	});

	it('ends at the recording length when that is shorter than the map', () => {
		const parts = timelineParts(map([[10, 150]]), 160);
		expect(parts.at(-1)).toEqual({ kind: 'outro', from: 150, to: 160 });
		expect(timelineParts(map([[10, 150]]), 140).at(-1)).toEqual({ kind: 'sung', from: 10, to: 140 });
	});
});

describe("the Soundstage's bar", () => {
	const plan = { segments: [{ from: 20, to: 60 }, { from: 80, to: 150 }], fade: 0 };

	it('is song time when nothing is trimmed', () => {
		expect(songTimeOnBar(undefined, 42, 200)).toBe(42);
	});

	it('counts only what plays, so a point on it is never one the trims skip', () => {
		expect(songTimeOnBar(plan, 0, 110)).toBe(20);
		expect(songTimeOnBar(plan, 39, 110)).toBe(59);
		expect(songTimeOnBar(plan, 50, 110)).toBe(90);
	});

	it('stops a second before the end and never goes before the start', () => {
		expect(songTimeOnBar(undefined, 200, 200)).toBe(199);
		expect(songTimeOnBar(plan, 110, 110)).toBe(149);
		expect(songTimeOnBar(plan, -5, 110)).toBe(20);
	});
});
