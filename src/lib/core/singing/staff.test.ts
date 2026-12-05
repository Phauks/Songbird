import { describe, expect, it } from 'vitest';
import { clefFor, drawnStep, ledgerLines, signature, legato, snapToBeats, songKey, staffLayout, staffPlace, staffView, STAFF_VIEW } from './staff.ts';
import type { MelodyNote } from './melody.ts';

const n = (start: number, end: number, midi: number): MelodyNote => ({ start, end, midi, long: false });

describe('key of the song', () => {
	it('finds C major from a C major scale and tune', () => {
		const notes = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60].map((m, i) => n(i, i + 1, m));
		expect(songKey(notes)).toMatchObject({ tonic: 0, minor: false, fifths: 0 });
	});

	it('finds G major and D major with their sharps', () => {
		const g = [67, 69, 71, 72, 74, 76, 78, 79, 74, 71, 67].map((m, i) => n(i, i + 1, m));
		expect(songKey(g)).toMatchObject({ tonic: 7, fifths: 1 });
		const d = [62, 64, 66, 67, 69, 71, 73, 74, 69, 66, 62].map((m, i) => n(i, i + 1, m));
		expect(songKey(d)).toMatchObject({ tonic: 2, fifths: 2 });
	});

	it('finds A minor and gives it no sharps or flats', () => {
		const a = [69, 71, 72, 74, 76, 77, 79, 81, 76, 72, 69, 69, 64, 69].map((m, i) => n(i, i + 1, m));
		expect(songKey(a)).toMatchObject({ tonic: 9, minor: true, fifths: 0 });
	});
});

describe('places on the staff', () => {
	it('puts middle C on step 0 and the treble lines on E G B D F', () => {
		expect(staffPlace(60, { fifths: 0 })).toEqual({ step: 0, accidental: null, alter: 0 });
		expect([64, 67, 71, 74, 77].map((m) => staffPlace(m, { fifths: 0 }).step)).toEqual([2, 4, 6, 8, 10]);
	});

	it('spells notes outside the key with a sharp, flat or natural', () => {
		expect(staffPlace(61, { fifths: 0 })).toEqual({ step: 0, accidental: 'sharp', alter: 1 });
		expect(staffPlace(66, { fifths: 1 })).toEqual({ step: 3, accidental: null, alter: 1 }); // F sharp in G major
		expect(staffPlace(65, { fifths: 1 })).toEqual({ step: 3, accidental: 'natural', alter: 0 }); // F natural in G major
		expect(staffPlace(70, { fifths: -1 })).toEqual({ step: 6, accidental: null, alter: -1 }); // B flat in F major
		expect(staffPlace(71, { fifths: -1 })).toEqual({ step: 6, accidental: 'natural', alter: 0 });
		expect(staffPlace(63, { fifths: -1 })).toEqual({ step: 2, accidental: 'flat', alter: -1 }); // E flat
	});

	it('knows the key signatures', () => {
		expect(signature(2)).toEqual([1, 0, 0, 1, 0, 0, 0]); // F and C sharp
		expect(signature(-2)).toEqual([0, 0, -1, 0, 0, 0, -1]); // B and E flat
	});

	it('picks treble with an 8 below for low tunes, with ledger lines off the staff', () => {
		expect(clefFor([n(0, 1, 48), n(1, 2, 52), n(2, 3, 55)])).toBe('treble8');
		expect(clefFor([n(0, 1, 67)])).toBe('treble');
		expect(drawnStep({ step: -7, accidental: null }, 'treble8')).toBe(0);
		expect(ledgerLines(0)).toEqual([0]);
		expect(ledgerLines(-3)).toEqual([0, -2]);
		expect(ledgerLines(6)).toEqual([]);
		expect(ledgerLines(13)).toEqual([12]);
	});
});

describe('notes snapped to the beat', () => {
	const beats = [0, 1, 2, 3, 4];

	it('moves starts and ends to the nearest sixteenth', () => {
		expect(snapToBeats([n(0.03, 0.97, 60), n(1.02, 1.48, 62)], beats)).toEqual([n(0, 1, 60), n(1, 1.5, 62)]);
	});

	it('gives a passing note shorter than a sixteenth to the note before it', () => {
		const out = snapToBeats([n(0, 0.9, 60), n(0.9, 0.98, 61), n(1, 2, 62)], beats);
		expect(out).toEqual([n(0, 1, 60), n(1, 2, 62)]);
	});

	it('keeps the longer of two notes landing on the same start, and leaves notes outside the beats', () => {
		const out = snapToBeats([n(1, 1.1, 64), n(1.1, 1.9, 65), n(6, 7, 67)], beats);
		expect(out).toEqual([n(1, 2, 65), n(6, 7, 67)]);
	});

	it('changes nothing without beats', () => {
		const notes = [n(0.03, 0.97, 60)];
		expect(snapToBeats(notes, [])).toEqual(notes);
	});
});

describe('staffView', () => {
	it('keeps the whole staff and room for the clef when the tune sits inside it', () => {
		expect(staffView([{ midi: 67 }, { midi: 69 }], { fifths: 0 }, 'treble')).toEqual({ low: -1, high: 12 });
	});
	it('widens to a low tune and ignores nothing when every note counts', () => {
		// G3 is three steps below middle C.
		expect(staffView([{ midi: 55 }, { midi: 60 }, { midi: 72 }], { fifths: 0 }, 'treble')).toEqual({ low: -4, high: 12 });
	});
	it('never shows more than the widest view', () => {
		expect(staffView([{ midi: 40 }, { midi: 100 }], { fifths: 0 }, 'treble')).toEqual(STAFF_VIEW);
	});
});

describe('legato', () => {
	it('closes gaps up to a fifth of a second and leaves longer rests', () => {
		const out = legato([n(0, 1, 60), n(1.15, 2, 62), n(2.5, 3, 64)]);
		expect(out.map((x) => [x.start, x.end])).toEqual([
			[0, 1.15],
			[1.15, 2],
			[2.5, 3]
		]);
	});
});

describe('staffLayout slides', () => {
	it('draws a short slide that opens a stretch into a nearby longer note as a slide', () => {
		const notes = [n(1, 1.2, 60), n(1.2, 2, 62), n(2, 2.2, 67)];
		const { notes: laid } = staffLayout(notes, 0, 0, 4, { fifths: 0 }, 'treble');
		expect(laid.map((x) => x.slide)).toEqual([true, false, false]);
	});
	it('keeps a short note that follows another note as a note', () => {
		const notes = [n(0.5, 1, 64), n(1, 1.2, 60), n(1.2, 2, 62)];
		const { notes: laid } = staffLayout(notes, 0, 0, 4, { fifths: 0 }, 'treble');
		expect(laid.map((x) => x.slide)).toEqual([false, false, false]);
	});
});
