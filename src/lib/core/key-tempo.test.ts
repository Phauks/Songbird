import { describe, expect, it } from 'vitest';
import {
	allowedKey,
	allowedRate,
	changeRate,
	DEFAULT_KEY_TEMPO,
	parseKeyTempoSettings,
	realSeconds,
	playedSecondsAt,
	stemRoute,
	transportKind,
	withKeyTempo
} from './key-tempo.ts';

const off = { ...DEFAULT_KEY_TEMPO, enabled: false };

describe('switching key and tempo off', () => {
	it('plays plain with no stretcher when the master switch is off', () => {
		expect(transportKind(off)).toBe('plain');
		expect(transportKind(DEFAULT_KEY_TEMPO)).toBe('live');
		expect(transportKind({ ...DEFAULT_KEY_TEMPO, engine: 'rendered' })).toBe('rendered');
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
		expect(stemRoute('vocals', off, 0.9)).toBe('direct');
		expect(stemRoute('drums', off, 0.9)).toBe('direct');
	});
});

describe('ranges', () => {
	it('keeps the key a whole number within the range', () => {
		expect(allowedKey(DEFAULT_KEY_TEMPO, 2.4)).toBe(2);
		expect(allowedKey(DEFAULT_KEY_TEMPO, -9)).toBe(-6);
		expect(allowedKey({ ...DEFAULT_KEY_TEMPO, keyRange: 3 }, 5)).toBe(3);
	});
	it('keeps the tempo within the range, to 0.01', () => {
		expect(allowedRate(DEFAULT_KEY_TEMPO, 0.5)).toBe(0.8);
		expect(allowedRate(DEFAULT_KEY_TEMPO, 1.333)).toBe(1.2);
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
	it('never shifts the drums, and stretches them only for a tempo change', () => {
		expect(stemRoute('drums', DEFAULT_KEY_TEMPO, 1)).toBe('direct');
		expect(stemRoute('drums', DEFAULT_KEY_TEMPO, 0.9)).toBe('stretch');
		expect(stemRoute('bass', DEFAULT_KEY_TEMPO, 1)).toBe('shift');
		expect(stemRoute('vocals', DEFAULT_KEY_TEMPO, 1)).toBe('shift');
		expect(stemRoute('instrumental', DEFAULT_KEY_TEMPO, 1)).toBe('shift');
	});
	it('shifts the drums with the rest when the host turns that off', () => {
		expect(stemRoute('drums', { ...DEFAULT_KEY_TEMPO, keepDrums: false }, 1)).toBe('shift');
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
		expect(parseKeyTempoSettings({ engine: 'rubberband' })).toBeNull();
		expect(parseKeyTempoSettings({ keyRange: 13 })).toBeNull();
		expect(parseKeyTempoSettings({ maxRate: 3 })).toBeNull();
		expect(parseKeyTempoSettings({ limiter: 'yes' })).toBeNull();
		expect(parseKeyTempoSettings({})).toBeNull();
		expect(parseKeyTempoSettings(null)).toBeNull();
	});
});
