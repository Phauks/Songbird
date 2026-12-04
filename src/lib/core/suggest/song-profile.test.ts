import { describe, expect, it } from 'vitest';
import type { MelodyNote } from '../singing/melody.ts';
import { profileFromArtist, profileFromVoiceType, quantile, songProfile, VOICE_TYPE_RANGES } from './song-profile.ts';

const note = (start: number, end: number, midi: number, long = false): MelodyNote => ({ start, end, midi, long });

describe('quantile', () => {
	it('walks the weighted table', () => {
		const t = { 60: 1, 62: 2, 64: 1 };
		expect(quantile(t, 0)).toBe(60);
		expect(quantile(t, 0.25)).toBe(60);
		expect(quantile(t, 0.5)).toBe(62);
		expect(quantile(t, 1)).toBe(64);
		expect(quantile({}, 0.5)).toBeNull();
	});
});

describe('songProfile', () => {
	it('weights notes by length and ignores a short ad-lib for low and high', () => {
		const notes = [note(0, 10, 60), note(10, 20, 62, true), note(20, 30, 64), note(30, 30.2, 79)];
		const p = songProfile({ notes, tuningCents: 0, pitchTag: 'test' })!;
		expect(p.seconds).toBeCloseTo(30.2);
		expect(p.pitchTime[60]).toBeCloseTo(10);
		expect(p.longTime).toEqual({ 62: 10 });
		expect(p.low).toBe(60);
		expect(p.high).toBe(64);
		expect(p.tessitura.median).toBe(62);
		expect(p.source).toBe('melody');
		expect(p.pitchTag).toBe('test');
		expect(p.notesPerSecond).toBeCloseTo(4 / 30.2);
	});

	it('applies the song tuning so pitches are in A = 440', () => {
		const p = songProfile({ notes: [note(0, 1, 60)], tuningCents: 60, pitchTag: 't' })!;
		expect(Object.keys(p.pitchTime)).toEqual(['61']);
	});

	it('gives null for a melody with no notes', () => {
		expect(songProfile({ notes: [], tuningCents: 0, pitchTag: 't' })).toBeNull();
	});

	it('splits duet parts, counting lines for both in both', () => {
		const notes = [note(0, 4, 50), note(4, 8, 65), note(8, 10, 57)];
		const parts = [
			{ start: 0, end: 4, part: 0 as const },
			{ start: 4, end: 8, part: 1 as const },
			{ start: 8, end: 10, part: 'both' as const }
		];
		const p = songProfile({ notes, tuningCents: 0, pitchTag: 't' }, parts)!;
		expect(p.parts).toBeDefined();
		expect(p.parts![0].pitchTime).toEqual({ 50: 4, 57: 2 });
		expect(p.parts![1].pitchTime).toEqual({ 65: 4, 57: 2 });
	});

	it('has no parts when every line is sung by both', () => {
		const p = songProfile({ notes: [note(0, 1, 60)], tuningCents: 0, pitchTag: 't' }, [{ start: 0, end: 1, part: 'both' }])!;
		expect(p.parts).toBeUndefined();
	});
});

describe('cold-start guesses', () => {
	it('averages same-artist songs, each counting equally', () => {
		const a = songProfile({ notes: [note(0, 100, 60)], tuningCents: 0, pitchTag: 't' })!;
		const b = songProfile({ notes: [note(0, 1, 64)], tuningCents: 0, pitchTag: 't' })!;
		const g = profileFromArtist([a, b])!;
		expect(g.source).toBe('artist');
		expect(g.pitchTime[60]).toBeCloseTo(1);
		expect(g.pitchTime[64]).toBeCloseTo(1);
		expect(profileFromArtist([])).toBeNull();
		expect(profileFromArtist([g])).toBeNull();
	});

	it('places a voice type in the middle of its range', () => {
		const g = profileFromVoiceType('tenor');
		const [lo, hi] = VOICE_TYPE_RANGES.tenor;
		expect(g.source).toBe('voice-type');
		expect(g.low).toBeGreaterThan(lo);
		expect(g.high).toBeLessThan(hi);
		expect(g.seconds).toBeCloseTo(60);
		expect(profileFromVoiceType('bass').tessitura.median).toBeLessThan(profileFromVoiceType('soprano').tessitura.median);
	});
});

describe('spansFromRanges', () => {
	it('splits time into each part and both', async () => {
		const { spansFromRanges } = await import('./song-profile.ts');
		expect(
			spansFromRanges(
				[
					[0, 10],
					[20, 30]
				],
				[
					[10, 25],
					[40, 50]
				]
			)
		).toEqual([
			{ start: 0, end: 10, part: 0 },
			{ start: 10, end: 20, part: 1 },
			{ start: 20, end: 25, part: 'both' },
			{ start: 25, end: 30, part: 0 },
			{ start: 40, end: 50, part: 1 }
		]);
		expect(spansFromRanges([], [])).toEqual([]);
	});
});
