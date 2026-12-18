import { describe, expect, it } from 'vitest';
import { emptyRoom, songSecondsAt, upgradeRoom, type RoomState } from './queue.ts';
import { parseClientMessage, type ClientMessage } from './protocol.ts';
import { applyMessage } from './room.ts';
import { afterSong, songEndsAt } from './song-end.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import type { SongMap } from '../playback/trim.ts';

const song = DEMO_SONGS[0];
let n = 0;
const context = (now = 0, extra: Partial<Parameters<typeof applyMessage>[3]> = {}) => ({ now, newId: () => `id${++n}`, ...extra });

function run(state: RoomState, message: ClientMessage, now = 0, extra: Partial<Parameters<typeof applyMessage>[3]> = {}): RoomState {
	const out = applyMessage(state, message, 'admin', context(now, extra));
	if (out.kind !== 'state') throw new Error(`expected state, got ${out.kind === 'error' ? out.reason : out.kind}`);
	return out.state;
}

function reason(state: RoomState, message: ClientMessage, now = 0): string | null {
	const out = applyMessage(state, message, 'admin', context(now));
	return out.kind === 'error' ? out.reason : null;
}

/** A room with Ana's song started at 0 (no countdown) and Ben's queued. */
function playing(): RoomState {
	let state = run(emptyRoom('ABCD'), { type: 'queueSettings', settings: { wait: 0 } });
	state = run(state, { type: 'enqueue', song, singer: 'Ana' });
	state = run(state, { type: 'enqueue', song: DEMO_SONGS[1], singer: 'Ben' });
	return run(state, { type: 'next' });
}

describe('queue settings', () => {
	it('starts with the next song starting by itself after 10 s, songs in the order added', () => {
		expect(emptyRoom('ABCD').queueSettings).toEqual({ autoNext: true, wait: 10, newSingersFirst: false });
		expect(upgradeRoom({ code: 'ABCD' }).queueSettings.wait).toBe(10);
		expect(upgradeRoom({ code: 'ABCD', queueSettings: { autoNext: false, wait: 7, newSingersFirst: true } as never }).queueSettings).toEqual({ autoNext: true, wait: 10, newSingersFirst: false });
	});

	it('takes the wait only in 5 s steps from 0 to 60', () => {
		const parse = (settings: unknown) => parseClientMessage(JSON.stringify({ type: 'queueSettings', settings }));
		expect(parse({ wait: 15 })).toEqual({ type: 'queueSettings', settings: { wait: 15 } });
		expect(parse({ wait: 0 })).not.toBeNull();
		expect(parse({ wait: 8 })).toBeNull();
		expect(parse({ wait: 65 })).toBeNull();
		expect(parse({ autoNext: 'yes' })).toBeNull();
		expect(parse({})).toBeNull();
	});

	it('counts down for the wait the host set before the next song', () => {
		let state = run(emptyRoom('ABCD'), { type: 'queueSettings', settings: { wait: 25 } });
		state = run(state, { type: 'enqueue', song, singer: 'Ana' });
		state = run(state, { type: 'next' }, 1000);
		expect(state.playback?.startedAt).toBe(26_000);
	});

	it('puts new songs at the end, or with New singers first ahead of singers with more songs', () => {
		const add = (state: RoomState, singer: string) => run(state, { type: 'enqueue', song, singer });
		let plain = add(add(add(emptyRoom('ABCD'), 'Ana'), 'Ana'), 'Ben');
		expect(plain.queue.map((e) => e.singer)).toEqual(['Ana', 'Ana', 'Ben']);
		let fair = run(emptyRoom('ABCD'), { type: 'queueSettings', settings: { newSingersFirst: true } });
		fair = add(add(add(fair, 'Ana'), 'Ana'), 'Ben');
		expect(fair.queue.map((e) => e.singer)).toEqual(['Ana', 'Ben', 'Ana']);
		// Rounds are kept either way.
		plain = add(plain, 'Ana');
		expect(plain.queue.at(-1)?.round).toBe(2);
	});

	it('shuffles the queue for the host only', () => {
		let state = emptyRoom('ABCD');
		for (const singer of ['Ana', 'Ben', 'Cy', 'Dee']) state = run(state, { type: 'enqueue', song, singer });
		const shuffled = run(state, { type: 'shuffleQueue' }, 0, { random: () => 0 });
		expect(shuffled.queue.map((e) => e.singer)).toEqual(['Ben', 'Cy', 'Dee', 'Ana']);
		expect(applyMessage(state, { type: 'shuffleQueue' }, 'guest', context()).kind).toBe('error');
	});
});

describe('waiting for the next song', () => {
	it('stops the countdown and puts the song back at the front', () => {
		let state = run(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' });
		state = run(state, { type: 'enqueue', song: DEMO_SONGS[1], singer: 'Ben' });
		state = run(state, { type: 'next' }, 0);
		const waited = run(state, { type: 'waitNext' }, 3000);
		expect(waited.nowPlaying).toBeNull();
		expect(waited.playback).toBeNull();
		expect(waited.queue.map((e) => e.singer)).toEqual(['Ana', 'Ben']);
		// Once the song has started, there is nothing to wait for.
		expect(reason(state, { type: 'waitNext' }, 11_000)).toBe('song-started');
	});

	it("puts back the key a song's start set when the host waits, and after a Stop the next song goes back to as written", () => {
		let state = run(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana', key: -2 });
		state = run(state, { type: 'enqueue', song: DEMO_SONGS[1], singer: 'Ben' });
		state = run(state, { type: 'next' }, 0);
		expect(state.mix.key).toBe(-2);
		const waited = run(state, { type: 'waitNext' }, 3000);
		expect(waited.mix.key).toBe(0);
		// Ana sings at -2, the host stops, then starts Ben's song: Ben sings as written.
		let stopped = run(state, { type: 'stop' }, 20_000);
		expect(stopped.mix.key).toBe(-2);
		stopped = run(stopped, { type: 'next' }, 21_000);
		expect(stopped.mix.key).toBe(0);
	});

	it('starts the song at once with Start now (restart)', () => {
		let state = run(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' });
		state = run(state, { type: 'next' }, 0);
		state = run(state, { type: 'restart' }, 4000);
		expect(state.playback?.startedAt).toBe(4000);
	});
});

describe('seeking', () => {
	it('moves the song to a point, and back or forward by seconds', () => {
		const state = playing();
		const at60 = run(state, { type: 'seek', to: 60 }, 10_000);
		expect(songSecondsAt(at60, 10_000)).toBeCloseTo(60);
		const back = run(at60, { type: 'seek', by: -15 }, 10_000);
		expect(songSecondsAt(back, 10_000)).toBeCloseTo(45);
		const start = run(back, { type: 'seek', by: -600 }, 10_000);
		expect(songSecondsAt(start, 10_000)).toBeCloseTo(0);
		// Never right at the end, which would end the song.
		const end = run(state, { type: 'seek', to: 10_000 }, 10_000);
		expect(songSecondsAt(end, 10_000)).toBeCloseTo(song.duration - 1);
	});

	it('keeps a paused song paused at the new point', () => {
		const paused = run(playing(), { type: 'pause' }, 5000);
		const moved = run(paused, { type: 'seek', to: 30 }, 9000);
		expect(moved.playback?.pausedAt).toBe(5000);
		expect(songSecondsAt(moved, 20_000)).toBeCloseTo(30);
		const resumed = run(moved, { type: 'resume' }, 20_000);
		expect(songSecondsAt(resumed, 21_000)).toBeCloseTo(31);
	});

	it('plays a skipped intro again when the host goes back into it', () => {
		const map: SongMap = { duration: song.duration, lines: [{ from: 40, to: 60 }, { from: 70, to: 120 }], beats: [], downbeats: [] };
		const songMap = () => map;
		let state = playing();
		state = { ...state, playback: { ...state.playback!, plan: { segments: [{ from: 30, to: song.duration }], fade: 0 } } };
		const sought = run(state, { type: 'seek', to: 10 }, 0, { songMap });
		expect(sought.playback?.plan?.segments[0].from).toBe(0);
		expect(songSecondsAt(sought, 0)).toBeCloseTo(10);
	});

	it('is refused with nothing on stage, and parses only one of to or by', () => {
		expect(reason(emptyRoom('ABCD'), { type: 'seek', to: 5 })).toBe('nothing-playing');
		const parse = (message: object) => parseClientMessage(JSON.stringify({ type: 'seek', ...message }));
		expect(parse({ to: 5 })).toEqual({ type: 'seek', to: 5 });
		expect(parse({ by: -15 })).toEqual({ type: 'seek', by: -15 });
		expect(parse({ to: 5, by: 1 })).toBeNull();
		expect(parse({})).toBeNull();
		expect(parse({ to: -1 })).toBeNull();
	});
});

describe('when a song ends', () => {
	it('knows the end time, and none while paused', () => {
		const state = playing();
		expect(songEndsAt(state, undefined)).toBe(song.duration * 1000);
		expect(songEndsAt(run(state, { type: 'pause' }, 1000), undefined)).toBeNull();
		// The recording's own length wins when it is shorter.
		expect(songEndsAt(state, { songId: song.id, step: 'ready', playable: true, seconds: 100 } as never)).toBe(100_000);
	});

	it('starts the next song, or lets the song go when the switch is off', () => {
		const state = playing();
		expect(afterSong(state, undefined, 1000)).toBeNull();
		expect(afterSong(state, undefined, song.duration * 1000)).toBe('next');
		const off = run(state, { type: 'queueSettings', settings: { autoNext: false } });
		expect(afterSong(off, undefined, song.duration * 1000)).toBe('stop');
		const stopped = run(off, { type: 'stop' }, song.duration * 1000);
		expect(stopped.nowPlaying).toBeNull();
		expect(stopped.queue.map((e) => e.singer)).toEqual(['Ben']);
	});
});
