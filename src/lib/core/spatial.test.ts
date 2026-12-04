import { describe, expect, it } from 'vitest';
import { firstBox, nextInDirection, score, type Box } from './spatial.ts';

const box = (x: number, y: number, width = 100, height = 44): Box => ({ x, y, width, height });

describe('nextInDirection', () => {
	// A row of three buttons, and a wide card below the first two.
	const pause = box(0, 0);
	const restart = box(110, 0);
	const next = box(220, 0);
	const queue = box(0, 100, 210);
	const boxes = [pause, restart, next, queue];

	it('moves along a row', () => {
		expect(nextInDirection(pause, boxes, 'right')).toBe(1);
		expect(nextInDirection(restart, boxes, 'right')).toBe(2);
		expect(nextInDirection(next, boxes, 'left')).toBe(1);
	});

	it('goes down to what lies below, even off to the side', () => {
		expect(nextInDirection(restart, boxes, 'down')).toBe(3);
		expect(nextInDirection(next, boxes, 'down')).toBe(3);
	});

	it('goes back up to the button most in line', () => {
		expect(nextInDirection(queue, boxes, 'up')).toBe(0);
	});

	it('stops at the edge', () => {
		expect(nextInDirection(pause, boxes, 'left')).toBe(-1);
		expect(nextInDirection(pause, boxes, 'up')).toBe(-1);
	});

	it('prefers a button in line over a nearer one off to the side', () => {
		const from = box(0, 0);
		const inLine = box(0, 200);
		const diagonal = box(150, 60);
		expect(nextInDirection(from, [from, diagonal, inLine], 'down')).toBe(2);
	});

	it('ignores boxes behind the focused one', () => {
		expect(score(box(100, 0), box(50, 0), 'right')).toBeNull();
	});
});

describe('firstBox', () => {
	it('starts at the top, on the start side', () => {
		const boxes = [box(200, 0), box(0, 0), box(0, 100)];
		expect(firstBox(boxes)).toBe(1);
		expect(firstBox(boxes, true)).toBe(0);
		expect(firstBox([])).toBe(-1);
	});
});
