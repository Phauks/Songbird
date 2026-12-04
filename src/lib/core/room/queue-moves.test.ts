import { describe, expect, it } from 'vitest';
import { queueMoves, shuffled } from './queue-moves.ts';

const names = (index: number, length: number) => queueMoves(index, length).map(({ move, toIndex }) => `${move}:${toIndex}`);

describe('queue moves', () => {
	it('offers every move in the middle of a long queue', () => {
		expect(names(2, 5)).toEqual(['top:0', 'up:1', 'down:3', 'bottom:4']);
	});

	it('leaves out moves that would change nothing or repeat another', () => {
		expect(names(0, 5)).toEqual(['down:1', 'bottom:4']);
		expect(names(1, 5)).toEqual(['up:0', 'down:2', 'bottom:4']);
		expect(names(3, 5)).toEqual(['top:0', 'up:2', 'down:4']);
		expect(names(4, 5)).toEqual(['top:0', 'up:3']);
	});

	it('offers nothing for a song alone in the queue or not in it', () => {
		expect(names(0, 1)).toEqual([]);
		expect(names(-1, 3)).toEqual([]);
		expect(names(3, 3)).toEqual([]);
	});
});

describe('shuffled', () => {
	it('keeps every song once, in an order set by the random source', () => {
		const queue = ['a', 'b', 'c', 'd'];
		expect(shuffled(queue, () => 0)).toEqual(['b', 'c', 'd', 'a']);
		expect(shuffled(queue, () => 0.999)).toEqual(queue);
		expect([...shuffled(queue, Math.random)].sort()).toEqual(queue);
		expect(queue).toEqual(['a', 'b', 'c', 'd']);
	});
});
