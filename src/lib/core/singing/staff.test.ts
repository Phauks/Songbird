import { describe, expect, it } from 'vitest';
import { clefFor, drawnStep, ledgerLines, signature, legato, songKey, staffLayout, staffPlace, staffView, stepAt, STAFF_VIEW } from './staff.ts';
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
		expect(staffPlace(60, { fifths: 0 })).toEqual({ step: 0, accidental: null, offKey: 0 });
		expect([64, 67, 71, 74, 77].map((m) => staffPlace(m, { fifths: 0 }).step)).toEqual([2, 4, 6, 8, 10]);
	});

	it('spells notes outside the key with a sharp, flat or natural', () => {
		expect(staffPlace(61, { fifths: 0 })).toEqual({ step: 0, accidental: 'sharp', offKey: 1 });
		expect(staffPlace(66, { fifths: 1 })).toEqual({ step: 3, accidental: null, offKey: 0 }); // F sharp in G major
		expect(staffPlace(65, { fifths: 1 })).toEqual({ step: 3, accidental: 'natural', offKey: -1 }); // F natural in G major
		expect(staffPlace(70, { fifths: -1 })).toEqual({ step: 6, accidental: null, offKey: 0 }); // B flat in F major
		expect(staffPlace(71, { fifths: -1 })).toEqual({ step: 6, accidental: 'natural', offKey: 1 });
		expect(staffPlace(63, { fifths: -1 })).toEqual({ step: 2, accidental: 'flat', offKey: -1 }); // E flat
	});

	it('knows the key signatures', () => {
		expect(signature(2)).toEqual([1, 0, 0, 1, 0, 0, 0]); // F and C sharp
		expect(signature(-2)).toEqual([0, 0, -1, 0, 0, 0, -1]); // B and E flat
	});

	it('picks treble with an 8 below for low tunes, with ledger lines off the staff', () => {
		expect(clefFor([n(0, 1, 48), n(1, 2, 52), n(2, 3, 55)])).toBe('treble8');
		expect(clefFor([n(0, 1, 67)])).toBe('treble');
		expect(drawnStep({ step: -7, accidental: null, offKey: 0 }, 'treble8')).toBe(0);
		expect(ledgerLines(0)).toEqual([0]);
		expect(ledgerLines(-3)).toEqual([0, -2]);
		expect(ledgerLines(6)).toEqual([]);
		expect(ledgerLines(13)).toEqual([12]);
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

describe('stepAt', () => {
	it('puts whole notes on their places and a slide between them', () => {
		expect(stepAt(64, { fifths: 0 }, 'treble')).toBe(2); // E4, bottom line
		expect(stepAt(65, { fifths: 0 }, 'treble')).toBe(3); // F4
		expect(stepAt(64.5, { fifths: 0 }, 'treble')).toBe(2.5);
		// F sharp sits on F's place, so F to F sharp stays on one step.
		expect(stepAt(65.5, { fifths: 0 }, 'treble')).toBe(3);
		expect(stepAt(52, { fifths: 0 }, 'treble8')).toBe(2);
	});
});
