import { describe, expect, it } from 'vitest';
import { demoMelody } from './demo-melody.ts';

describe('demoMelody', () => {
	it('makes the same sorted, non-overlapping melody for the same song', () => {
		const a = demoMelody('demo-01', 214);
		expect(demoMelody('demo-01', 214)).toEqual(a);
		expect(demoMelody('demo-02', 214).notes).not.toEqual(a.notes);
		expect(a.notes.length).toBeGreaterThan(50);
		for (let i = 1; i < a.notes.length; i++) expect(a.notes[i].start).toBeGreaterThanOrEqual(a.notes[i - 1].end);
		expect(a.notes.some((n) => n.long)).toBe(true);
		expect(a.notes[a.notes.length - 1].end).toBeLessThan(214);
		expect(a.contour.length).toBe(21400);
	});
});
