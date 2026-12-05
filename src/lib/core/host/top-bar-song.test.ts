import { describe, expect, it } from 'vitest';
import { DEMO_SONGS } from '#lib/core/songs/songs.ts';
import type { QueueEntry } from '#lib/core/room/queue.ts';
import type { SongPrep } from '#lib/core/prep/prep.ts';
import { topBarSong } from './top-bar-song.ts';

const entry = (id: string, song = DEMO_SONGS[0]): QueueEntry => ({ id, song, singer: 'Ana', round: 0, addedAt: 0 });
const ready = (songId: string): SongPrep => ({ songId, step: 'ready', progress: null, secondsLeft: null, playable: true, updatedAt: 0 });
const working = (songId: string): SongPrep => ({ songId, step: 'separating', progress: 0.4, secondsLeft: 30, playable: false, updatedAt: 0 });

describe('topBarSong', () => {
	it('shows nothing with no room or an empty queue', () => {
		expect(topBarSong(null, {})).toBeNull();
		expect(topBarSong({ nowPlaying: null, queue: [] }, {})).toBeNull();
	});

	it('shows the song on stage while one plays', () => {
		const playing = entry('e1');
		expect(topBarSong({ nowPlaying: playing, queue: [entry('e2', DEMO_SONGS[1])] }, {})).toEqual({ kind: 'playing', entry: playing });
	});

	it('shows the next song before any song has played, ready or not', () => {
		const next = entry('e1');
		expect(topBarSong({ nowPlaying: null, queue: [next] }, { [next.song.id]: ready(next.song.id) })).toEqual({ kind: 'next', entry: next, badge: 'ready' });
		expect(topBarSong({ nowPlaying: null, queue: [next] }, { [next.song.id]: working(next.song.id) })).toEqual({ kind: 'next', entry: next, badge: 'working' });
		expect(topBarSong({ nowPlaying: null, queue: [next] }, {})).toEqual({ kind: 'next', entry: next, badge: 'waiting' });
	});
});
