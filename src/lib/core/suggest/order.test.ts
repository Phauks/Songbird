import { describe, expect, it } from 'vitest';
import { steadyOrder } from './order.ts';

const rows = (...keys: string[]) => keys.map((key) => ({ key }));
const keys = (list: { key: string }[]) => list.map((row) => row.key);

describe('steadyOrder', () => {
	it('shows a first answer in the order the room ranked it', () => {
		expect(keys(steadyOrder([], rows('a', 'b', 'c')))).toEqual(['a', 'b', 'c']);
	});

	it('keeps songs on screen in place and adds new ones at the end', () => {
		// The longer answer ranks a new song first and moves an old one down.
		expect(keys(steadyOrder(['a', 'b', 'c'], rows('x', 'c', 'a', 'b', 'y')))).toEqual(['a', 'b', 'c', 'x', 'y']);
	});

	it('drops songs the room no longer lists', () => {
		expect(keys(steadyOrder(['a', 'b', 'c'], rows('c', 'a')))).toEqual(['a', 'c']);
	});

	it('lists a song once when the room names it twice', () => {
		const first = { key: 'a', from: 'well' };
		expect(steadyOrder([], [first, { key: 'a', from: 'like' }])).toEqual([first]);
	});

	it('hands back the newest copy of a row', () => {
		const newer = { key: 'a', note: 'new' };
		expect(steadyOrder(['a'], [newer])[0]).toBe(newer);
	});
});
