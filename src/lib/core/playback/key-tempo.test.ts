import { describe, expect, it } from 'vitest';
import {
	keyTempoChips,
	rangeChoices,
	stepKey,
	stepRate,
	allowedKey,
	allowedRate,
	changeRate,
	DEFAULT_KEY_TEMPO,
	parseKeyTempoSettings,
	realSeconds,
	playedSecondsAt,
	stemRoute,
	transportKind,
	withKeyTempo,
	roughTempo
} from './key-tempo.ts';

const off = { ...DEFAULT_KEY_TEMPO, enabled: false };

describe('switching key and tempo off', () => {
	it('plays plain with no stretcher when the master switch is off', () => {
		expect(transportKind(off)).toBe('plain');
		expect(transportKind(DEFAULT_KEY_TEMPO)).toBe('live');
		expect(transportKind({ ...DEFAULT_KEY_TEMPO, engine: 'live-light' })).toBe('live-light');
	});
	it('locks key at 0 and tempo at 1.00x when either is off', () => {
		expect(allowedKey(off, 3)).toBe(0);
		expect(allowedRate(off, 0.9)).toBe(1);
		expect(allowedKey({ ...DEFAULT_KEY_TEMPO, key: false }, 3)).toBe(0);
		expect(allowedRate({ ...DEFAULT_KEY_TEMPO, key: false }, 0.9)).toBe(0.9);
		expect(allowedRate({ ...DEFAULT_KEY_TEMPO, tempo: false }, 0.9)).toBe(1);
		expect(allowedKey({ ...DEFAULT_KEY_TEMPO, tempo: false }, 3)).toBe(3);
	});
	it('routes every stem straight through when off', () => {
		expect(stemRoute('vocals', off, 0.9, 2)).toBe('direct');
		expect(stemRoute('drums', off, 0.9, 2)).toBe('direct');
	});
});

describe('ranges', () => {
	it('keeps the key a whole number within the range', () => {
		expect(allowedKey(DEFAULT_KEY_TEMPO, 2.4)).toBe(2);
		expect(allowedKey(DEFAULT_KEY_TEMPO, -9)).toBe(-6);
		expect(allowedKey({ ...DEFAULT_KEY_TEMPO, keyRange: 3 }, 5)).toBe(3);
	});
	it('keeps the tempo within the range, to 0.01', () => {
		expect(allowedRate(DEFAULT_KEY_TEMPO, 0.3)).toBe(0.5);
		expect(allowedRate(DEFAULT_KEY_TEMPO, 1.9)).toBe(1.5);
		expect(allowedRate(DEFAULT_KEY_TEMPO, 1.333)).toBe(1.33);
		expect(allowedRate({ ...DEFAULT_KEY_TEMPO, minRate: 0.8, maxRate: 1.2 }, 0.5)).toBe(0.8);
		expect(allowedRate(DEFAULT_KEY_TEMPO, 0.876)).toBe(0.88);
		expect(allowedRate(DEFAULT_KEY_TEMPO, Number.NaN)).toBe(1);
	});
	it('always allows 1.00x when the host narrows the range', () => {
		const s = withKeyTempo(DEFAULT_KEY_TEMPO, { minRate: 1.1, maxRate: 0.9 });
		expect(s.minRate).toBe(1);
		expect(s.maxRate).toBe(1);
	});
});

describe('drums', () => {
	it('never shifts the drums: as they are at 1.00x, on their own stretcher at other tempos', () => {
		expect(stemRoute('drums', DEFAULT_KEY_TEMPO, 1, 2)).toBe('direct');
		expect(stemRoute('drums', DEFAULT_KEY_TEMPO, 0.9, -1)).toBe('stretch');
		expect(stemRoute('bass', DEFAULT_KEY_TEMPO, 1, 2)).toBe('shift');
		expect(stemRoute('vocals', DEFAULT_KEY_TEMPO, 1, 2)).toBe('shift');
		expect(stemRoute('instrumental', DEFAULT_KEY_TEMPO, 1, 2)).toBe('shift');
	});
	it('stretches the drums with the other parts for a tempo change at the song key', () => {
		expect(stemRoute('drums', DEFAULT_KEY_TEMPO, 1.2, 0)).toBe('shift');
		expect(stemRoute('vocals', DEFAULT_KEY_TEMPO, 1.2, 0)).toBe('shift');
	});
	it('plays every part as it is at the song key and tempo', () => {
		expect(stemRoute('drums', DEFAULT_KEY_TEMPO, 1, 0)).toBe('direct');
		expect(stemRoute('vocals', DEFAULT_KEY_TEMPO, 1, 0)).toBe('direct');
	});
	it('shifts the drums with the rest when the host turns that off', () => {
		expect(stemRoute('drums', { ...DEFAULT_KEY_TEMPO, keepDrums: false }, 1, 2)).toBe('shift');
	});
});

describe('the song clock', () => {
	it('runs at the rate, and stands still while paused', () => {
		expect(playedSecondsAt({ startedAt: 1000, pausedAt: null }, 11_000)).toBe(10);
		expect(playedSecondsAt({ startedAt: 1000, pausedAt: null, rate: 0.8 }, 11_000)).toBeCloseTo(8);
		expect(playedSecondsAt({ startedAt: 1000, pausedAt: 6000, rate: 0.8 }, 11_000)).toBeCloseTo(4);
		expect(playedSecondsAt({ startedAt: 5000, pausedAt: null }, 3000)).toBe(-2);
	});
	it('carries on from the same point after a tempo change', () => {
		const before = { startedAt: 0, pausedAt: null };
		const after = changeRate(before, 0.8, 20_000);
		expect(playedSecondsAt(after, 20_000)).toBeCloseTo(20);
		expect(playedSecondsAt(after, 30_000)).toBeCloseTo(28);
		const back = changeRate(after, 1, 30_000);
		expect(playedSecondsAt(back, 30_000)).toBeCloseTo(28);
		expect(changeRate(after, 0.8, 99)).toBe(after);
	});
	it('keeps lyrics, the song map and scoring in step at the widest range (0.5x and 1.5x)', () => {
		// Lyrics, song parts and scoring all read song seconds from this clock, so they follow the rate.
		const half = changeRate({ startedAt: 0, pausedAt: null }, 0.5, 0);
		expect(playedSecondsAt(half, 60_000)).toBeCloseTo(30);
		const fast = changeRate(half, 1.5, 60_000);
		expect(playedSecondsAt(fast, 60_000)).toBeCloseTo(30);
		expect(playedSecondsAt(fast, 80_000)).toBeCloseTo(60);
		expect(realSeconds(180, 0.5)).toBe(360);
		expect(realSeconds(180, 1.5)).toBeCloseTo(120);
	});
	it('marks tempos slower than 0.75x as possibly rough', () => {
		expect(roughTempo(0.5)).toBe(true);
		expect(roughTempo(0.7)).toBe(true);
		expect(roughTempo(0.75)).toBe(false);
		expect(roughTempo(1.5)).toBe(false);
	});
	it('keeps a paused song at the same point when the tempo changes', () => {
		const paused = { startedAt: 0, pausedAt: 10_000 };
		const slowed = changeRate(paused, 0.5, 50_000);
		expect(playedSecondsAt(slowed, 50_000)).toBeCloseTo(10);
		expect(slowed.pausedAt).toBe(10_000);
	});
	it('turns song seconds into real seconds', () => {
		expect(realSeconds(90, 0.9)).toBeCloseTo(100);
		expect(realSeconds(90)).toBe(90);
	});
});

describe('parseKeyTempoSettings', () => {
	it('takes only well-formed fields', () => {
		expect(parseKeyTempoSettings({ enabled: false })).toEqual({ enabled: false });
		expect(parseKeyTempoSettings({ engine: 'live-light', keyRange: 4, minRate: 0.754 })).toEqual({ engine: 'live-light', keyRange: 4, minRate: 0.75 });
		// The dropped "prepared ahead" engine, from a room saved before it was removed, plays live.
		expect(parseKeyTempoSettings({ engine: 'rendered' })).toEqual({ engine: 'live' });
		expect(parseKeyTempoSettings({ engine: 'rubberband' })).toBeNull();
		expect(parseKeyTempoSettings({ keyRange: 13 })).toBeNull();
		expect(parseKeyTempoSettings({ maxRate: 3 })).toBeNull();
		expect(parseKeyTempoSettings({ limiter: 'yes' })).toBeNull();
		expect(parseKeyTempoSettings({})).toBeNull();
		expect(parseKeyTempoSettings(null)).toBeNull();
	});
});

describe('stepper controls', () => {
	it('steps the key by a semitone, stopping at the range', () => {
		expect(stepKey(DEFAULT_KEY_TEMPO, 0, 1)).toBe(1);
		expect(stepKey(DEFAULT_KEY_TEMPO, -6, -1)).toBe(-6);
		expect(stepKey({ ...DEFAULT_KEY_TEMPO, key: false }, 2, 1)).toBe(0);
	});
	it('steps the tempo by 0.05 on the grid, stopping at the range', () => {
		expect(stepRate(DEFAULT_KEY_TEMPO, 1, -1)).toBe(0.95);
		expect(stepRate(DEFAULT_KEY_TEMPO, 0.9, 1)).toBe(0.95);
		expect(stepRate(DEFAULT_KEY_TEMPO, 0.5, -1)).toBe(0.5);
		expect(stepRate(DEFAULT_KEY_TEMPO, 1.5, 1)).toBe(1.5);
		expect(stepRate(DEFAULT_KEY_TEMPO, 0.55, -1)).toBe(0.5);
		expect(stepRate(DEFAULT_KEY_TEMPO, 1.45, 1)).toBe(1.5);
		expect(stepRate({ ...DEFAULT_KEY_TEMPO, minRate: 0.83 }, 0.83, 1)).toBe(0.85);
		expect(stepRate(DEFAULT_KEY_TEMPO, 0.93, -1)).toBe(0.9);
		expect(stepRate({ ...DEFAULT_KEY_TEMPO, tempo: false }, 0.9, 1)).toBe(1);
	});
	it('offers ranges that always include the original', () => {
		const choices = rangeChoices();
		expect(choices.keyRange).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
		expect(choices.minRate[0]).toBe(0.5);
		expect(choices.minRate.at(-1)).toBe(1);
		expect(choices.maxRate).toEqual([1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.45, 1.5]);
	});
	it('shows chips only for a change', () => {
		expect(keyTempoChips({ key: 0, tempo: 1 })).toEqual({ key: null, tempo: null });
		expect(keyTempoChips({ key: 2, tempo: 0.9 })).toEqual({ key: 2, tempo: 0.9 });
	});
});
