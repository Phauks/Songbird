import { describe, expect, it } from 'vitest';
import {
	advance,
	carryMics,
	DEFAULT_MICS,
	DEFAULT_MIX,
	elapsedSeconds,
	emptyRoom,
	entryToTakeBack,
	fairInsert,
	moveEntry,
	ownsEntry,
	removeEntry,
	secondsUntil,
	sungTonight,
	upgradeRoom,
	type QueueEntry
} from './queue.ts';
import { DEMO_SONGS, searchSongs } from '../songs/songs.ts';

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

	it('puts a newcomer ahead of someone on their second song', () => {
		let queue: QueueEntry[] = [];
		queue = add(queue, 'Ana');
		queue = add(queue, 'Ana');
		const state = advance({ ...emptyRoom('ABCD'), queue });
		expect(state.nowPlaying?.singer).toBe('Ana');
		const withBen = fairInsert(state.queue, { id: 'ben', song, singer: 'Ben', addedAt: 99 }, sungTonight(state));
		expect(singers(withBen)).toEqual(['Ben', 'Ana']);
	});

	it('counts songs already sung tonight', () => {
		const sung = [{ id: 'h1', song, singer: 'Cy', round: 0, addedAt: 0 }];
		let queue: QueueEntry[] = add([], 'Ana');
		queue = fairInsert(queue, { id: 'cy', song, singer: 'Cy', addedAt: 1 }, sung);
		queue = fairInsert(queue, { id: 'dee', song, singer: 'Dee', addedAt: 2 }, sung);
		expect(singers(queue)).toEqual(['Ana', 'Dee', 'Cy']);
	});
});

describe('playback', () => {
	it('tracks elapsed time through a pause', () => {
		const queue = add([], 'Ana');
		const started = advance({ ...emptyRoom('ABCD'), queue }, 1_000);
		expect(elapsedSeconds(started, 11_000)).toBe(10);
		const paused = { ...started, playback: { startedAt: 1_000, pausedAt: 11_000 } };
		expect(elapsedSeconds(paused, 60_000)).toBe(10);
	});

	it('counts what is left of the current song in the wait', () => {
		let queue: QueueEntry[] = add([], 'A');
		queue = add(queue, 'B');
		const state = advance({ ...emptyRoom('ABCD'), queue }, 0);
		expect(secondsUntil(state, state.queue[0].id, 60_000)).toBe(song.duration - 60);
	});

	it('fills in fields an older saved room lacks', () => {
		const old = { code: 'ABCD', nowPlaying: null, queue: [], history: [] };
		const room = upgradeRoom(old);
		expect(room.mix.drums).toBe(100);
		expect(room.display.video).toBe(false);
		expect(room.join).toEqual({ url: null, code: null, installable: false });
	});

	it('keeps the join address, code and install flag of a saved room', () => {
		const join = { url: 'https://songbird.example.com/join/KXPTRM', code: 'KXPTRM', installable: true };
		expect(upgradeRoom({ code: 'KXPTRM', join }).join).toEqual(join);
	});

	it('gives back the code of a room saved without it', () => {
		const saved = { code: 'ASCEND', join: { url: 'https://songbird.example.com/join/ASCEND', code: null, installable: false } };
		expect(upgradeRoom(saved).join).toEqual({ url: 'https://songbird.example.com/join/ASCEND', code: 'ASCEND', installable: true });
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

describe('mics when the singers change mid-song', () => {
	const mics = (...singers: (string | null)[]) => DEFAULT_MICS.map((mic, index) => ({ ...mic, singer: singers[index] ?? null }));
	const names = (list: { singer: string | null }[]) => list.map((mic) => mic.singer);

	it("hands a replaced singer's mic to the person who took their place", () => {
		expect(names(carryMics(mics('Maya', 'Jonah'), ['Maya', 'Jonah'], ['Priya', 'Jonah']))).toEqual(['Priya', 'Jonah']);
	});

	it('keeps everyone still singing on their own mic', () => {
		expect(names(carryMics(mics('Maya', 'Jonah'), ['Maya', 'Jonah'], ['Jonah']))).toEqual([null, 'Jonah']);
		expect(names(carryMics(mics('Jonah', 'Maya'), ['Maya', 'Jonah'], ['Jonah', 'Maya']))).toEqual(['Jonah', 'Maya']);
	});

	it('gives a new singer a free wired mic, and nobody a second one', () => {
		expect(names(carryMics(mics('Maya', null), ['Maya'], ['Maya', 'Sam']))).toEqual(['Maya', 'Sam']);
		expect(names(carryMics(mics('Maya', 'Jonah'), ['Maya', 'Jonah'], ['Maya', 'Jonah', 'Sam']))).toEqual(['Maya', 'Jonah']);
	});

	it('leaves someone the host took off the mics without one', () => {
		expect(names(carryMics(mics('Maya', null), ['Maya', 'Jonah'], ['Maya', 'Jonah']))).toEqual(['Maya', null]);
	});
});

describe('saved mixer levels', () => {
	it('take the starting level for a level that is missing or not a number, and read no older faders', () => {
		const room = upgradeRoom({ code: 'ABCD', mix: { music: 60, guide: 5, mic1: 40, drums: 'loud' } as never });
		expect(room.mix).toEqual({ ...DEFAULT_MIX, mic1: 40 });
	});

	it('keep stem levels saved by this version', () => {
		const room = upgradeRoom({ code: 'ABCD', mix: { vocals: 30, backing: 55, drums: 100, bass: 0, guitar: 40, piano: 20, other: 50, mic1: 70, mic2: 70, master: 80, key: -2, tempo: 0.9, muted: ['bass'] } });
		expect(room.mix).toEqual({ vocals: 30, backing: 55, drums: 100, bass: 0, guitar: 40, piano: 20, other: 50, mic1: 70, mic2: 70, master: 80, key: -2, tempo: 0.9, muted: ['bass'] });
	});

	it('give guitar and piano the starting level when a saved mix has only four stems', () => {
		const room = upgradeRoom({ code: 'ABCD', mix: { vocals: 30, drums: 100, bass: 0, other: 50, mic1: 70, mic2: 70, key: 0, tempo: 1, muted: [] } as never });
		expect(room.mix.guitar).toBe(DEFAULT_MIX.guitar);
		expect(room.mix.piano).toBe(DEFAULT_MIX.piano);
	});

	it('give backing vocals the starting level when a saved mix has none', () => {
		const room = upgradeRoom({ code: 'ABCD', mix: { vocals: 30, drums: 100, bass: 0, guitar: 40, piano: 20, other: 50, mic1: 70, mic2: 70, key: 0, tempo: 1, muted: [] } as never });
		expect(room.mix.backing).toBe(DEFAULT_MIX.backing);
		expect(room.mix.vocals).toBe(30);
	});
});

describe('micsFor', () => {
	it('gives wired mics to the singers in order, skipping anyone singing into their phone', async () => {
		const { micsFor, emptyRoom } = await import('./queue.ts');
		const room = emptyRoom('ABCD');
		const mics = [...room.mics, { id: 'phone-x', label: "Ana's phone", kind: 'phone' as const, singer: 'Ana', deviceId: 'x', delay: null }];
		const entry = { id: 'e', song: room.history[0]?.song ?? ({} as never), singer: 'Ana', partners: ['Ben'], round: 0, addedAt: 0 };
		const result = micsFor(mics, entry);
		expect(result.map((m) => m.singer)).toEqual(['Ben', null, 'Ana']);
	});
});

describe('taking a song back out of the queue', () => {
	const other = DEMO_SONGS[1];
	const entries: QueueEntry[] = [
		{ id: 'a', song, singer: 'Ana', deviceId: 'dev-ana', round: 0, addedAt: 1 },
		{ id: 'b', song: other, singer: 'Ben', round: 0, addedAt: 2 },
		{ id: 'c', song, singer: 'Ben', deviceId: 'dev-ben', round: 0, addedAt: 3 }
	];
	const isSong = (entry: QueueEntry) => entry.song.id === song.id;

	it('owns an entry by device id, else by name', () => {
		expect(ownsEntry(entries[0], { name: 'Ana', deviceId: 'dev-ana' })).toBe(true);
		expect(ownsEntry(entries[0], { name: 'Ana', deviceId: 'other' })).toBe(false);
		expect(ownsEntry(entries[1], { name: 'ben' })).toBe(true);
		expect(ownsEntry(entries[1], {})).toBe(false);
	});

	it('takes the newest entry of the song on the host screen', () => {
		expect(entryToTakeBack(entries, isSong)?.id).toBe('c');
	});

	it('takes only an entry the guest device owns', () => {
		expect(entryToTakeBack(entries, isSong, { name: 'Ana', deviceId: 'dev-ana' })?.id).toBe('a');
		expect(entryToTakeBack(entries, isSong, { name: 'Cleo', deviceId: 'dev-cleo' })).toBeNull();
	});
});
