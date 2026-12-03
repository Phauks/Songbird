import { describe, expect, it } from 'vitest';
import type { MelodyNote } from './melody.ts';
import { centsOff, noteAt, ScoreSession, vibratoSeconds, type SungFrame } from './scoring.ts';

const notes: MelodyNote[] = [
	{ start: 1, end: 2, midi: 60, long: true },
	{ start: 2, end: 2.5, midi: 62, long: false },
	{ start: 3, end: 4.5, midi: 64, long: true }
];
const melody = { notes, tuningCents: 0 };

/** The singer's frames every 10 ms from `from` to `to`, at pitch(t). */
function sing(from: number, to: number, pitch: (t: number) => number | null): SungFrame[] {
	const out: SungFrame[] = [];
	for (let k = Math.round(from * 100); k < Math.round(to * 100); k++) out.push({ t: k / 100, midi: pitch(k / 100) });
	return out;
}

/** Sings every note exactly, optionally shifted in time and pitch. */
function perfect(shiftSeconds = 0, cents = 0): SungFrame[] {
	return sing(0, 5, (t) => {
		const i = noteAt(notes, t - shiftSeconds);
		return i < 0 ? null : notes[i].midi + cents / 100;
	});
}

describe('helpers', () => {
	it('folds octaves only when asked', () => {
		expect(centsOff(48.1, 60, true)).toBeCloseTo(10);
		expect(centsOff(48.1, 60, false)).toBeCloseTo(-1190);
	});

	it('finds the note at a time', () => {
		expect(noteAt(notes, 0.5)).toBe(-1);
		expect(noteAt(notes, 1)).toBe(0);
		expect(noteAt(notes, 2.2)).toBe(1);
		expect(noteAt(notes, 2.7)).toBe(-1);
		expect(noteAt(notes, 4.49)).toBe(2);
	});

	it('measures vibrato at 5.5 Hz and ignores a steady or slowly bending note', () => {
		const vib = Array.from({ length: 150 }, (_, i) => 40 * Math.sin(2 * Math.PI * 5.5 * i * 0.01));
		expect(vibratoSeconds(vib, 0.01)).toBeGreaterThan(1.2);
		expect(vibratoSeconds(Array(150).fill(0), 0.01)).toBe(0);
		expect(vibratoSeconds(Array.from({ length: 150 }, (_, i) => i), 0.01)).toBe(0);
		const fast = Array.from({ length: 150 }, (_, i) => 40 * Math.sin(2 * Math.PI * 14 * i * 0.01));
		expect(vibratoSeconds(fast, 0.01)).toBe(0);
	});
});

describe('ScoreSession', () => {
	it('gives a perfect singer full marks for pitch, timing and steadiness', () => {
		const s = new ScoreSession(melody);
		s.push(perfect());
		const r = s.result();
		expect(r.pitch).toBeCloseTo(1, 2);
		expect(r.timing).toBe(1);
		expect(r.steadiness).toBe(1);
		expect(r.longNotesHeld).toBe(2);
		expect(r.total).toBeGreaterThan(99);
	});

	it('gives silence zero', () => {
		const s = new ScoreSession(melody);
		s.push(sing(0, 5, () => null));
		expect(s.result().total).toBe(0);
	});

	it('accepts singing an octave down unless octave-free is off', () => {
		const low = perfect(0, -1200);
		const free = new ScoreSession(melody);
		free.push(low);
		expect(free.result().pitch).toBeCloseTo(1, 2);
		const strictOctave = new ScoreSession(melody, { octaveFree: false });
		strictOctave.push(low);
		expect(strictOctave.result().pitch).toBe(0);
	});

	it('uses the strictness tolerance', () => {
		const sharp = perfect(0, 40); // 40 cents sharp throughout
		const normal = new ScoreSession(melody, { strictness: 'normal' });
		normal.push(sharp);
		expect(normal.result().pitch).toBeCloseTo(1, 2);
		const strict = new ScoreSession(melody, { strictness: 'strict' });
		strict.push(sharp);
		expect(strict.result().pitch).toBe(0);
	});

	it('follows a key change', () => {
		const up2 = perfect(0, 200);
		const s = new ScoreSession(melody, { keyShift: 2 });
		s.push(up2);
		expect(s.result().pitch).toBeCloseTo(1, 2);
	});

	it('leaves out the parts the host turned off, and the rest share their weight', () => {
		const all = new ScoreSession(melody);
		all.push(perfect(0.2));
		const noTiming = new ScoreSession(melody, { parts: { timing: false, steadiness: true, bonus: true } });
		noTiming.push(perfect(0.2));
		expect(noTiming.result().total).toBeGreaterThan(all.result().total);
		const pitchOnly = new ScoreSession(melody, { parts: { timing: false, steadiness: false, bonus: false } });
		pitchOnly.push(perfect());
		const r = pitchOnly.result();
		expect(r.bonus).toBe(0);
		expect(r.total).toBeGreaterThan(99);
	});

	it('takes timing off for coming in late', () => {
		const s = new ScoreSession(melody);
		s.push(perfect(0.2));
		const r = s.result();
		expect(r.notes[0].onset).toBeCloseTo(0.2, 2);
		expect(r.timing).toBeLessThan(0.6);
		expect(r.timing).toBeGreaterThan(0.3);
		expect(r.pitch).toBeLessThan(1);
	});

	it('marks down a long note that drifts and rewards one with vibrato', () => {
		const drifting = new ScoreSession(melody);
		// Every note sung, but the long notes wander 45 cents up and down, slowly (1.5 times a second).
		drifting.push(
			sing(0, 5, (t) => {
				const i = noteAt(notes, t);
				if (i < 0) return null;
				const n = notes[i];
				return n.midi + (n.long ? 0.45 * Math.sin(2 * Math.PI * 1.5 * (t - n.start)) : 0);
			})
		);
		const vibrato = new ScoreSession(melody);
		vibrato.push(
			sing(0, 5, (t) => {
				const i = noteAt(notes, t);
				if (i < 0) return null;
				const n = notes[i];
				return n.midi + (n.long ? 0.4 * Math.sin(2 * Math.PI * 5.5 * (t - n.start)) : 0);
			})
		);
		const d = drifting.result();
		const v = vibrato.result();
		expect(d.steadiness).toBeLessThan(0.9);
		expect(v.steadiness).toBe(1);
		expect(v.vibratoSeconds).toBeGreaterThan(1.5);
		expect(v.bonus).toBeGreaterThan(d.bonus);
	});

	it('judges frames live and scores only finished notes', () => {
		const s = new ScoreSession(melody);
		const judged = s.push([
			{ t: 0.5, midi: 60 },
			{ t: 1.2, midi: 60.2 },
			{ t: 1.3, midi: 61 },
			{ t: 1.4, midi: null }
		]);
		expect(judged.map((j) => j.hit)).toEqual([null, true, false, null]);
		expect(judged.map((j) => j.note)).toEqual([null, 0, 0, 0]);
		s.push(perfect().filter((f) => f.t >= 1.5));
		expect(s.result(2.1).notes.length).toBe(1);
		expect(s.result().notes.length).toBe(3);
	});

	it('counts a streak and a per-line share', () => {
		const s = new ScoreSession(melody);
		// Miss the first note, sing the rest.
		s.push(perfect().filter((f) => f.t >= 2));
		expect(s.streak(5)).toBe(2);
		expect(s.shareBetween(0, 2.6)).toBeCloseTo(0.5 / 1.5, 2);
		expect(s.shareBetween(2.6, 5)).toBeCloseTo(1, 2);
	});

	it('copes with frames arriving out of order', () => {
		const s = new ScoreSession(melody);
		const frames = perfect();
		s.push(frames.slice(200));
		s.push(frames.slice(0, 200));
		expect(s.result().pitch).toBeCloseTo(1, 2);
	});
});

describe('duets', () => {
	it('scores a singer only on notes inside their own lines', () => {
		// This singer has the first two notes; someone else sings the third, so silence there costs nothing.
		const session = new ScoreSession(melody, { ranges: [[1, 2.5]] });
		session.push(sing(0, 5, (t) => (t >= 1 && t < 2.5 ? notes[noteAt(notes, t)].midi : null)));
		const result = session.result();
		expect(result.notes).toHaveLength(2);
		expect(result.pitch).toBeCloseTo(1);
		const solo = new ScoreSession(melody);
		solo.push(sing(0, 5, (t) => (t >= 1 && t < 2.5 ? notes[noteAt(notes, t)].midi : null)));
		expect(solo.result().total).toBeLessThan(result.total);
		// Frames over someone else's note keep the full melody's numbering: no note, no judgement.
		const judged = new ScoreSession(melody, { ranges: [[2, 5]] }).push([{ t: 1.5, midi: 60 }, { t: 3.5, midi: 64 }]);
		expect(judged.map((j) => [j.note, j.hit])).toEqual([[null, null], [2, true]]);
		// A note that starts just before the line's first word still counts.
		expect(new ScoreSession(melody, { ranges: [[2.9, 5]] }).result().notes).toHaveLength(1);
		expect(new ScoreSession(melody, { ranges: [[2.9, 5]] }).result().longNotes).toBe(1);
	});
});
