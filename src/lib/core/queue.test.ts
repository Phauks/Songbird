import { describe, expect, it } from 'vitest';
import { advance, emptyRoom, fairInsert, moveEntry, removeEntry, secondsUntil, type QueueEntry } from './queue.ts';
import { DEMO_SONGS, searchSongs } from './songs.ts';

const song = DEMO_SONGS[0];
let counter = 0;
const add = (queue: QueueEntry[], singer: string) =>
	fairInsert(queue, { id: `e${++counter}`, song, singer, addedAt: counter });
const singers = (queue: QueueEntry[]) => queue.map((entry) => entry.singer);

describe('fair rotation', () => {
	it('puts a second song after everyone else has one', () => {
		let queue: QueueEntry[] = [];
		queue = add(queue, 'Ana');
		queue = add(queue, 'Ana');
		queue = add(queue, 'Ben');
		queue = add(queue, 'Cy');
		expect(singers(queue)).toEqual(['Ana', 'Ben', 'Cy', 'Ana']);
	});

	it('treats names without case or spacing differences as one singer', () => {
		let queue: QueueEntry[] = [];
		queue = add(queue, 'Ana');
		queue = add(queue, ' ana ');
		queue = add(queue, 'Ben');
		expect(queue.map((entry) => entry.round)).toEqual([0, 0, 1]);
	});

	it('moves a singer up when their earlier song is removed', () => {
		let queue: QueueEntry[] = [];
		queue = add(queue, 'Ana');
		queue = add(queue, 'Ana');
		const first = queue[0].id;
		queue = removeEntry(queue, first);
		expect(queue[0].round).toBe(0);
		queue = add(queue, 'Ben');
		expect(singers(queue)).toEqual(['Ana', 'Ben']);
	});

	it('lowers the singer rounds when their song starts', () => {
		let queue: QueueEntry[] = [];
		queue = add(queue, 'Ana');
		queue = add(queue, 'Ana');
		const state = advance({ ...emptyRoom('ABCD'), queue });
		expect(state.nowPlaying?.singer).toBe('Ana');
		expect(state.queue[0].round).toBe(0);
		// A new singer now waits behind Ana's second song, which joined earlier in the same round.
		expect(singers(add(state.queue, 'Ben'))).toEqual(['Ana', 'Ben']);
	});
});

describe('queue edits', () => {
	it('moves an entry to a position', () => {
		let queue: QueueEntry[] = [];
		for (const name of ['A', 'B', 'C']) queue = add(queue, name);
		expect(singers(moveEntry(queue, queue[2].id, 0))).toEqual(['C', 'A', 'B']);
	});

	it('sends the current song to history on advance', () => {
		let queue: QueueEntry[] = [];
		queue = add(queue, 'A');
		queue = add(queue, 'B');
		const once = advance({ ...emptyRoom('ABCD'), queue });
		const twice = advance(once);
		expect(twice.nowPlaying?.singer).toBe('B');
		expect(twice.history.map((entry) => entry.singer)).toEqual(['A']);
	});

	it('estimates the wait from song lengths', () => {
		let queue: QueueEntry[] = [];
		queue = add(queue, 'A');
		queue = add(queue, 'B');
		const state = { ...emptyRoom('ABCD'), queue };
		expect(secondsUntil(state, queue[1].id)).toBe(song.duration);
	});
});

describe('search', () => {
	it('matches every word in title or artist, ignoring case', () => {
		expect(searchSongs('neon ferries').map((s) => s.id)).toEqual(['demo-01']);
		expect(searchSongs('')).toHaveLength(DEMO_SONGS.length);
	});
});
