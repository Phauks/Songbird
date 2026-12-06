import { describe, expect, it } from 'vitest';
import { notePitch, notesBetween, noteRange, parseMelody } from './melody.ts';

const file = {
	version: 1,
	pitch_tag: 'pyin-songbird-1',
	hop_seconds: 0.01,
	tuning_cents: -12,
	notes: [
		{ start: 1, end: 1.5, midi: 60, long: false },
		{ start: 1.5, end: 3, midi: 64, long: true },
		{ start: 4, end: 4.2, midi: 67, long: false }
	],
	contour: [0, 6000, 6012],
	seconds_taken: 0.5
};

describe('parseMelody', () => {
	it('reads the processor file', () => {
		const m = parseMelody(file);
		expect(m?.pitchTag).toBe('pyin-songbird-1');
		expect(m?.notes[1]).toEqual({ start: 1.5, end: 3, midi: 64, long: true });
		expect(m?.contour).toEqual([0, 6000, 6012]);
	});

	it('reads the backing vocals notes, and leaves damaged ones out', () => {
		const backing_notes = [{ start: 1, end: 2, midi: 67, long: false }];
		expect(parseMelody({ ...file, backing_notes })?.backing).toEqual([{ start: 1, end: 2, midi: 67, long: false }]);
		expect(parseMelody(file)?.backing).toBeUndefined();
		const damaged = parseMelody({ ...file, backing_notes: [{ start: 2, end: 1, midi: 60 }] });
		expect(damaged?.notes).toHaveLength(3);
		expect(damaged?.backing).toBeUndefined();
	});

	it('refuses broken files', () => {
		expect(parseMelody(null)).toBeNull();
		expect(parseMelody({ ...file, version: 2 })).toBeNull();
		expect(parseMelody({ ...file, notes: [{ start: 2, end: 1, midi: 60 }] })).toBeNull();
		expect(parseMelody({ ...file, contour: [-1] })).toBeNull();
		expect(parseMelody({ ...file, hop_seconds: 0 })).toBeNull();
	});
});

describe('melody helpers', () => {
	const m = parseMelody(file)!;

	it('puts tuning and key change into a note pitch', () => {
		expect(notePitch(m, m.notes[0])).toBeCloseTo(59.88);
		expect(notePitch(m, m.notes[0], -2)).toBeCloseTo(57.88);
	});

	it('finds the notes in a window for the lane', () => {
		expect(notesBetween(m.notes, 0, 1).length).toBe(0);
		expect(notesBetween(m.notes, 1.2, 3.5).map((n) => n.midi)).toEqual([60, 64]);
		expect(notesBetween(m.notes, 3.5, 10).map((n) => n.midi)).toEqual([67]);
	});

	it('gives the range', () => {
		expect(noteRange(m.notes)).toEqual({ low: 60, high: 67 });
		expect(noteRange([])).toBeNull();
	});
});
