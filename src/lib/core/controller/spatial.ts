/**
 * Moving between buttons with a d-pad: from the focused box, find the best box in the pressed
 * direction. Modelled on CSS Spatial Navigation Level 1 (https://www.w3.org/TR/css-nav-1/,
 * "find the best candidate"): only boxes wholly past the edge in that direction count, then the
 * nearest wins, with sideways distance weighed more than distance along the direction and boxes
 * that overlap the focused one sideways preferred. The weights are our own tuning.
 */
import type { Direction } from './pad.ts';

export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Boxes may overlap the edge by this many pixels and still count (borders, outlines). */
const SLACK = 2;
/** Sideways distance counts this many times as much as distance along the direction. */
const SIDEWAYS_WEIGHT = 4;

function overlap(a1: number, a2: number, b1: number, b2: number): number {
	return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));
}

/** How good `to` is as the next box from `from` going `direction`; null when it is not that way. */
export function score(from: Box, to: Box, direction: Direction): number | null {
	const horizontal = direction === 'left' || direction === 'right';
	let along: number;
	switch (direction) {
		case 'right':
			along = to.x - (from.x + from.width);
			break;
		case 'left':
			along = from.x - (to.x + to.width);
			break;
		case 'down':
			along = to.y - (from.y + from.height);
			break;
		case 'up':
			along = from.y - (to.y + to.height);
			break;
	}
	if (along < -SLACK) return null;
	along = Math.max(0, along);

	const [f1, f2, t1, t2] = horizontal
		? [from.y, from.y + from.height, to.y, to.y + to.height]
		: [from.x, from.x + from.width, to.x, to.x + to.width];
	const shared = overlap(f1, f2, t1, t2);
	const sideways = shared > 0 ? 0 : Math.min(Math.abs(t1 - f2), Math.abs(f1 - t2));
	// Among boxes in line with this one, the one sharing more of its edge wins ties.
	return along + SIDEWAYS_WEIGHT * sideways - Math.sqrt(shared);
}

/** Index of the best box to move to, or -1 when nothing lies that way. */
export function nextInDirection(from: Box, boxes: readonly Box[], direction: Direction): number {
	let best = -1;
	let bestScore = Infinity;
	boxes.forEach((box, index) => {
		if (box === from) return;
		const value = score(from, box, direction);
		if (value !== null && value < bestScore) {
			best = index;
			bestScore = value;
		}
	});
	return best;
}

/** The box to start on when nothing is focused yet: the top one, then the leftmost (start side). */
export function firstBox(boxes: readonly Box[], rightToLeft = false): number {
	let best = -1;
	boxes.forEach((box, index) => {
		if (best < 0) return void (best = index);
		const top = boxes[best];
		const higher = box.y < top.y - SLACK;
		const sameRow = Math.abs(box.y - top.y) <= SLACK;
		const nearerStart = rightToLeft ? box.x + box.width > top.x + top.width : box.x < top.x;
		if (higher || (sameRow && nearerStart)) best = index;
	});
	return best;
}
