import { describe, expect, it } from 'vitest';
import { noteName, RangeCheck } from './range-check.ts';

const hop = 0.01;
function sing(check: RangeCheck, from: number, seconds: number, midi: number | ((t: number) => number | null)) {
	const frames = [];
	for (let t = 0; t < seconds; t += hop) frames.push({ time: from + t, midi: typeof midi === 'number' ? midi : midi(t) });
	check.push(frames);
}

describe('range check', () => {
	it('counts a note held for two seconds', () => {
		const check = new RangeCheck();
		sing(check, 0, 2.1, 57.2);
		expect(check.lowest).toBe(57);
		expect(check.highest).toBe(57);
	});

	it('does not count a note held too briefly', () => {
		const check = new RangeCheck();
		sing(check, 0, 1.5, 50);
		expect(check.held.size).toBe(0);
		expect(check.current).toBe(50);
		expect(check.progress).toBeGreaterThan(0.7);
	});

	it('starts again after a silence or a jump', () => {
		const check = new RangeCheck();
		sing(check, 0, 1.2, 50);
		sing(check, 1.5, 1.2, 50); // a 0.3 s gap ends the first try
		expect(check.held.size).toBe(0);
		sing(check, 3, 1, 62);
		sing(check, 4, 1.5, 55); // a jump to another note
		expect(check.held.size).toBe(0);
	});

	it('allows a little wobble and keeps the lowest and highest held notes', () => {
		const check = new RangeCheck();
		sing(check, 0, 2.2, (t) => 48 + 0.3 * Math.sin(t * 30));
		sing(check, 3, 2.2, 67);
		sing(check, 6, 2.2, 60);
		expect(check.lowest).toBe(48);
		expect(check.highest).toBe(67);
	});

	it('ignores noise outside a singing range', () => {
		const check = new RangeCheck();
		sing(check, 0, 3, 110);
		expect(check.held.size).toBe(0);
	});

	it('names notes', () => {
		expect(noteName(60)).toBe('C4');
		expect(noteName(69)).toBe('A4');
		expect(noteName(63)).toBe('D#4');
		expect(noteName(40)).toBe('E2');
	});
});
