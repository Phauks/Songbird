import { describe, expect, it } from 'vitest';
import type { MelodyNote } from '../singing/melody.ts';
import type { SungFrame } from '../singing/scoring.ts';
import {
	addPerformance,
	emptyVoice,
	hitRates,
	parseVoice,
	summarizeVoice,
	voiceFromRangeCheck,
	voiceSeconds,
	type Performance
} from './singer-profile.ts';

const notes: MelodyNote[] = [
	{ start: 0, end: 2, midi: 60, long: true },
	{ start: 2, end: 4, midi: 64, long: true },
	{ start: 4, end: 6, midi: 67, long: true }
];
const melody = { notes, tuningCents: 0 };

/** Frames every 10 ms from 0 to `to`, at pitch(t). */
function sing(to: number, pitch: (t: number) => number | null): SungFrame[] {
	const out: SungFrame[] = [];
	for (let k = 0; k < Math.round(to * 100); k++) out.push({ t: k / 100, midi: pitch(k / 100) });
	return out;
}

const perf = (frames: SungFrame[], extra: Partial<Performance> = {}): Performance => ({
	melody,
	frames,
	keyShift: 0,
	strictness: 'normal',
	hop: 0.01,
	at: 1_000,
	...extra
});

const DAY = 864e5;

describe('addPerformance', () => {
	it('books only notes in the singer part of a duet', () => {
		// They sang the first note; the other two were their partner's.
		const v = addPerformance(emptyVoice(), perf(sing(2, () => 60), { ranges: [[0, 2]] }));
		expect(v.asked).toEqual({ 60: 2 });
		expect(v.hit[60]).toBeCloseTo(2);
	});

	it('books every note sung in tune as asked and hit', () => {
		const v = addPerformance(emptyVoice(), perf(sing(6, (t) => notes.find((n) => t >= n.start && t < n.end)!.midi)));
		expect(v.asked).toEqual({ 60: 2, 64: 2, 67: 2 });
		expect(v.hit[60]).toBeCloseTo(2);
		expect(v.hit[67]).toBeCloseTo(2);
		expect(voiceSeconds(v)).toBeCloseTo(6);
		expect(v.updatedAt).toBe(1_000);
	});

	it('books notes at the octave the singer used', () => {
		const v = addPerformance(emptyVoice(), perf(sing(6, (t) => notes.find((n) => t >= n.start && t < n.end)!.midi - 12)));
		expect(Object.keys(v.asked).map(Number)).toEqual([48, 52, 55]);
		expect(v.hit[55]).toBeCloseTo(2);
	});

	it('counts a missed high note as asked, not hit', () => {
		const v = addPerformance(emptyVoice(), perf(sing(6, (t) => (t < 4 ? notes.find((n) => t >= n.start && t < n.end)!.midi : 65))));
		expect(v.asked[67]).toBe(2);
		expect(v.hit[67]).toBe(0);
	});

	it('books a silent note at the octave used most in the song', () => {
		const v = addPerformance(emptyVoice(), perf(sing(6, (t) => (t < 4 ? notes.find((n) => t >= n.start && t < n.end)!.midi - 12 : null))));
		expect(v.asked[55]).toBe(2);
		expect(v.hit[55]).toBe(0);
	});

	it('applies the key change to the notes', () => {
		const v = addPerformance(emptyVoice(), perf(sing(6, (t) => notes.find((n) => t >= n.start && t < n.end)!.midi - 2), { keyShift: -2 }));
		expect(Object.keys(v.asked).map(Number)).toEqual([58, 62, 65]);
		expect(v.hit[65]).toBeCloseTo(2);
	});

	it('stops at upTo when the singer stopped early', () => {
		const v = addPerformance(emptyVoice(), perf(sing(6, () => 60), { upTo: 2 }));
		expect(v.asked).toEqual({ 60: 2 });
	});

	it('fades older singing by its half-life', () => {
		const first = addPerformance(emptyVoice(), perf(sing(2, () => 60), { upTo: 2, at: DAY }));
		const later = addPerformance(first, perf([], { upTo: 0, at: DAY + 182 * DAY }));
		expect(later.asked[60]).toBeCloseTo(1);
	});
});

describe('hitRates and summarizeVoice', () => {
	it('gives null with no evidence', () => {
		expect(hitRates(emptyVoice())).toBeNull();
		expect(summarizeVoice(emptyVoice())).toBeNull();
	});

	it('falls off beyond the highest note heard and fills gaps between notes', () => {
		const rates = hitRates(voiceFromRangeCheck(50, 52, 0))!;
		expect(rates(51)).toBeCloseTo(1);
		expect(rates(53)).toBeCloseTo(0.6);
		expect(rates(54)).toBeCloseTo(0.36);
		const gap = { version: 1, asked: { 50: 10, 54: 10 }, hit: { 50: 10, 54: 0 }, updatedAt: 0 };
		const r = hitRates(gap)!;
		expect(r(52)).toBeCloseTo((r(50) + r(54)) / 2);
	});

	it('summarises reach and comfort', () => {
		const v = { version: 1, asked: { 48: 10, 50: 10, 55: 10, 60: 10 }, hit: { 48: 9, 50: 9, 55: 9, 60: 1 }, updatedAt: 0 };
		const s = summarizeVoice(v)!;
		expect(s.floor).toBe(48);
		expect(s.ceiling).toBe(55);
		expect(s.comfort.low).toBe(48);
		expect(s.comfort.high).toBe(55);
		expect(s.seconds).toBe(40);
	});
});

describe('parseVoice', () => {
	it('round-trips and rejects junk', () => {
		const v = voiceFromRangeCheck(50, 55, 7);
		expect(parseVoice(JSON.parse(JSON.stringify(v)))).toEqual(v);
		expect(parseVoice(null)).toBeNull();
		expect(parseVoice({ ...v, version: 99 })).toBeNull();
		expect(parseVoice({ ...v, asked: { x: 1 } })).toBeNull();
		expect(parseVoice({ ...v, hit: { 50: -1 } })).toBeNull();
	});
});
