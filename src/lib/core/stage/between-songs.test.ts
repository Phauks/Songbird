import { describe, expect, it } from 'vitest';
import { emptyRoom, READY_SECONDS, type QueueEntry, type RoomState } from '../room/queue.ts';
import type { SongScore } from '../singing/live-score.ts';
import type { SongTally } from '../party/tally.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import { AFTER_LAST_SONG_MS, betweenSongs } from './between-songs.ts';
import { STANDINGS_SECONDS } from '../party/settings.ts';

const song = DEMO_SONGS[0];
const entry = (id: string) => ({ id, song, singer: 'Ana', round: 0 }) as QueueEntry;
const score = (entryId: string, at: number): SongScore => ({ entryId, title: song.title, artist: song.artist, at, singers: [] });
const tally = (entryId: string, at: number, extra: Partial<SongTally> = {}): SongTally =>
	({ entryId, songId: song.id, title: song.title, artist: song.artist, at, round: 0, singers: [], cheers: 0, votes: {}, voteStyle: 'stars', ...extra }) as SongTally;

/** A room where song `last` just ended at time 1000 and was scored. */
function room(extra: Partial<RoomState> = {}): RoomState {
	return { ...emptyRoom('ABCD'), history: [entry('last')], scores: [score('last', 1000)], ...extra };
}

describe('betweenSongs', () => {
	it('shows the last score during the first part of the countdown', () => {
		const live = room();
		expect(betweenSongs(live, entry('next'), READY_SECONDS + 1, 2000)).toEqual({ card: 'score', score: live.scores[0] });
		expect(betweenSongs(live, entry('next'), READY_SECONDS, 2000)).toBeNull();
	});

	it('keeps the score up for a while after the last song when nobody is queued', () => {
		const live = room();
		expect(betweenSongs(live, null, 0, 1000 + AFTER_LAST_SONG_MS.score - 1)?.card).toBe('score');
		expect(betweenSongs(live, null, 0, 1000 + AFTER_LAST_SONG_MS.score)).toBeNull();
	});

	it('shows no score with scoring off, or for an older song', () => {
		expect(betweenSongs(room({ scoring: { ...emptyRoom('ABCD').scoring, enabled: false } }), null, 0, 2000)).toBeNull();
		expect(betweenSongs(room({ scores: [score('older', 1000)] }), null, 0, 2000)).toBeNull();
	});

	it('follows the score with the party leaderboard, or the teams card when playing Teams', () => {
		const party = { ...emptyRoom('ABCD').party, on: true, leaderboard: true, between: true };
		const live = room({ party, tally: [tally('last', 1000)] });
		expect(betweenSongs(live, entry('next'), READY_SECONDS + STANDINGS_SECONDS + 1, 2000)?.card).toBe('score');
		expect(betweenSongs(live, entry('next'), READY_SECONDS + 1, 2000)).toEqual({ card: 'standings' });
		expect(betweenSongs({ ...live, party: { ...party, game: 'teams' } }, entry('next'), READY_SECONDS + 1, 2000)).toEqual({ card: 'teams' });
		// After the last song, the score gives way to the leaderboard sooner.
		expect(betweenSongs(live, null, 0, 1000 + AFTER_LAST_SONG_MS.scoreBeforeStandings)).toEqual({ card: 'standings' });
	});

	it('uses the host’s get-ready time', () => {
		const live = room({ queueSettings: { ...emptyRoom('ABCD').queueSettings, wait: 20 } });
		expect(betweenSongs(live, entry('next'), 21, 2000)?.card).toBe('score');
		expect(betweenSongs(live, entry('next'), 19, 2000)).toBeNull();
	});
});
