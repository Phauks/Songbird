import { describe, expect, it, vi } from 'vitest';
import type { PopularityProvider, SongRef } from '../../src/lib/core/ports.ts';
import { emptyLibrary } from '../../src/lib/core/songs/library.ts';
import { emptyRoom } from '../../src/lib/core/room/queue.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { SUGGEST_COUNTS, type SuggestionsView } from '../../src/lib/core/suggest/messages.ts';
import { Suggestions } from '../src/suggestions.ts';

const song = (n: number): Song => ({ id: `deezer:${n}`, title: `Song ${n}`, artist: `Artist ${n}`, duration: 200, colors: ['#000000', '#111111'] });

/** A popular list of `total` songs, read `page` at a time; `asked` keeps the offsets read. */
function popular(total: number, page = 100) {
	const asked: number[] = [];
	const source: PopularityProvider = {
		id: 'fake',
		async topSongs(offset) {
			asked.push(offset);
			const songs: SongRef[] = [];
			for (let n = offset; n < Math.min(total, offset + page); n++) songs.push({ title: `Song ${n}`, artist: `Artist ${n}`, listeners: total - n });
			return { songs, next: offset + page >= total ? null : offset + page };
		}
	};
	return { source, asked };
}

function setUp(popularity: PopularityProvider, queued: Song[] = [], search: (query: string) => Promise<Song[]> = async (query) => [song(Number(query.split(' ').pop()))]) {
	const views: SuggestionsView[] = [];
	const ws = {
		send(text: string) {
			const message = JSON.parse(text) as { type: string; view: SuggestionsView };
			if (message.type === 'suggestions') views.push(message.view);
		}
	};
	const suggestions = new Suggestions({
		stored: { settings: { wikidata: false }, voices: undefined },
		save: async () => undefined,
		library: emptyLibrary,
		room: () => ({
			...emptyRoom('ABCD'),
			queue: queued.map((entry, index) => ({ id: `e${index}`, song: entry, singer: '', round: 0, addedAt: 0, addedBy: 'Host' }))
		}),
		catalog: {
			id: 'fake',
			name: 'Fake',
			// Every popular song is in the catalogue under its own number.
			search,
			get: async () => undefined
		},
		isPrepared: () => false,
		readMelody: async () => null,
		duetRanges: async () => null,
		publish: () => undefined,
		sources: { similar: [], popularity, voicePrior: { id: 'fake', voiceType: async () => null } }
	});
	const ask = (count?: number) => suggestions.handle(ws, { type: 'suggest', mode: 'room', ...(count ? { count } : {}) }, { role: 'admin' });
	return { ask, views, last: () => views[views.length - 1] };
}

describe('suggestions that load more', () => {
	it('reads the popular songs a page at a time, only as far as the list asked for needs', async () => {
		vi.useFakeTimers();
		try {
			const { source, asked } = popular(250);
			const { ask, last } = setUp(source);

			await ask(SUGGEST_COUNTS.step);
			// Nothing is known yet: the answer comes at once and says songs are being looked up.
			expect(last()).toMatchObject({ count: 30, more: false, finding: true });
			expect(last().shelves.like).toHaveLength(0);

			await vi.runAllTimersAsync();
			// One page of 100 fills a list of 30: the list is cut there, and no second page was read.
			expect(last().shelves.like).toHaveLength(30);
			expect(last()).toMatchObject({ count: 30, more: true, finding: false });
			expect(asked).toEqual([0]);

			// The end of the list came into view: 60 songs. Twice the count is kept ready, so the second page is read.
			await ask(60);
			await vi.runAllTimersAsync();
			expect(last().shelves.like).toHaveLength(60);
			expect(asked).toEqual([0, 100]);

			// Past the end of the source the list stops growing and says so.
			await ask(300);
			await vi.runAllTimersAsync();
			expect(last().shelves.like).toHaveLength(250);
			expect(last()).toMatchObject({ count: 300, more: false, finding: false });
			expect(asked).toEqual([0, 100, 200]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("keeps a popular song on the room's list after someone adds it to the queue", async () => {
		vi.useFakeTimers();
		try {
			const { source } = popular(20);
			const queued: Song[] = [];
			const { ask, last } = setUp(source, queued);
			await ask(30);
			await vi.runAllTimersAsync();
			expect(last().shelves.like.map((s) => s.song.id)).toContain('deezer:3');
			// The host taps + on it: the row stays, with its reason, so the + can show a check.
			queued.push(song(3));
			await ask(30);
			expect(last().shelves.like.find((s) => s.song.id === 'deezer:3')?.reason).toEqual({ kind: 'popular' });
		} finally {
			vi.useRealTimers();
		}
	});

	it('leaves out a popular song the catalogue does not have, rather than show another song by its artist', async () => {
		vi.useFakeTimers();
		try {
			const { source } = popular(4);
			// Song 2 is missing: the catalogue answers another song by Artist 2.
			const search = async (query: string) => {
				const n = Number(query.split(' ').pop());
				return [n === 2 ? { ...song(2), id: 'deezer:99', title: 'Another song' } : song(n)];
			};
			const { ask, last } = setUp(source, [], search);
			await ask(30);
			await vi.runAllTimersAsync();
			expect(last().shelves.like.map((s) => s.song.id)).toEqual(['deezer:0', 'deezer:1', 'deezer:3']);
		} finally {
			vi.useRealTimers();
		}
	});

	it('gives a phone its short lists when no count is asked for', async () => {
		vi.useFakeTimers();
		try {
			const { source, asked } = popular(250);
			const { ask, last } = setUp(source);
			await ask();
			await vi.runAllTimersAsync();
			expect(last().shelves.like).toHaveLength(SUGGEST_COUNTS.base);
			expect(last().count).toBe(SUGGEST_COUNTS.base);
			expect(asked).toEqual([0]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('keeps what it has and stops asking when the source fails', async () => {
		vi.useFakeTimers();
		try {
			let calls = 0;
			const failing: PopularityProvider = {
				id: 'fake',
				async topSongs() {
					calls++;
					throw new Error('no answer');
				}
			};
			const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
			const { ask, last } = setUp(failing);
			await ask(30);
			await vi.runAllTimersAsync();
			// One try; the screens are told nothing more is coming, so no row waits forever.
			expect(calls).toBe(1);
			expect(last()).toMatchObject({ more: false, finding: false });
			quiet.mockRestore();
		} finally {
			vi.useRealTimers();
		}
	});
});
