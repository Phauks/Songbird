import { describe, expect, it } from 'vitest';
import type { QueueEntry } from '../room/queue.ts';
import type { SongScore } from '../singing/live-score.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import { DEFAULT_PARTY } from './settings.ts';
import { castVote, crowdResult, MAX_VOTES_PER_SONG, recordSong, voterKey, VOTE_SECONDS, votingOpen, type SongTally } from './tally.ts';

/** The extras that used to start on: leaderboard, crowd vote and awards. */
const ALL_ON = { ...DEFAULT_PARTY, leaderboard: true, vote: true, awards: true };

const on = { ...ALL_ON };
const entry: QueueEntry = { id: 'e1', song: DEMO_SONGS[0], singer: 'Ana', partners: ['Ben'], round: 0, addedAt: 0 };
const singer = (name: string, total: number) => ({
	singer: name,
	micId: 'mic1',
	total,
	pitch: 0.8,
	timing: 0.9,
	steadiness: 0.7,
	bonus: 0,
	onset: 0,
	vibratoSeconds: 2,
	longNotes: 0,
	longNotesHeld: 0,
	notesInTune: 1,
	noteCount: 1,
	lines: []
});
const score: SongScore = { entryId: 'e1', title: 't', artist: 'a', at: 0, singers: [singer('Ana', 80), singer('Ben', 70)] };

describe('party tally', () => {
	it('records nothing while every game and extra is off', () => {
		expect(recordSong([], DEFAULT_PARTY, entry, score, { cheers: 3 }, 1000)).toEqual([]);
	});

	it('records every singer with plain and song-fair scores, cheers and a voting window', () => {
		const [song] = recordSong([], on, entry, score, { cheers: 3, fair: { difficulty: 1, past: [], baseline: null } }, 1000);
		expect(song.singers.map((s) => [s.name, s.score, s.fair])).toEqual([
			['Ana', 80, 85],
			['Ben', 70, 75]
		]);
		expect(song.cheers).toBe(3);
		expect(song.voteUntil).toBe(1000 + VOTE_SECONDS * 1000);
		expect(votingOpen(song, 1000)).toBe(true);
	});

	it('keeps singers of an unscored song, and records a song only once', () => {
		const once = recordSong([], { ...on, vote: false }, entry, null, { cheers: 0 }, 5);
		expect(once[0].singers[0]).toEqual({ name: 'Ana', score: null, fair: null });
		expect(once[0].voteUntil).toBe(0);
		expect(recordSong(once, on, entry, null, { cheers: 0 }, 6)).toHaveLength(1);
	});

	describe('votes', () => {
		const tally: SongTally[] = recordSong([], on, entry, score, { cheers: 0 }, 0);
		const voter = { deviceId: 'phone-cara-123', name: 'Cara' };

		it('takes one vote per phone, which it can change while voting is open', () => {
			let next = castVote(tally, on, { entryId: 'e1', value: 3 }, voter, 1000) as SongTally[];
			next = castVote(next, on, { entryId: 'e1', value: 5 }, voter, 2000) as SongTally[];
			next = castVote(next, on, { entryId: 'e1', value: 4 }, { ...voter, deviceId: 'phone-dan-456', name: 'Dan' }, 2000) as SongTally[];
			expect(crowdResult(next[0])).toEqual({ value: 4.5, count: 2 });
			expect(Object.keys(next[0].votes)).toContain(voterKey('phone-cara-123'));
			expect(JSON.stringify(next)).not.toContain('phone-cara-123');
		});

		it('turns down votes for your own song, after the window, without a phone id, or with votes off', () => {
			expect(castVote(tally, on, { entryId: 'e1', value: 5 }, { ...voter, name: 'ben' }, 0)).toBe('own-song');
			expect(castVote(tally, on, { entryId: 'e1', value: 5 }, voter, VOTE_SECONDS * 1000)).toBe('voting-closed');
			expect(castVote(tally, on, { entryId: 'nope', value: 5 }, voter, 0)).toBe('voting-closed');
			expect(castVote(tally, on, { entryId: 'e1', value: 5 }, { name: 'Cara' }, 0)).toBe('no-device-id');
			expect(castVote(tally, { ...on, vote: false }, { entryId: 'e1', value: 5 }, voter, 0)).toBe('votes-off');
		});

		it('keeps no more than MAX_VOTES_PER_SONG votes on a song, while those already in can change theirs', () => {
			const votes = Object.fromEntries(Array.from({ length: MAX_VOTES_PER_SONG }, (_, i) => [voterKey(`phone-${i}-device`), 3]));
			const full: SongTally[] = [{ ...tally[0], votes }];
			expect(castVote(full, on, { entryId: 'e1', value: 5 }, voter, 1000)).toBe('voting-closed');
			const changed = castVote(full, on, { entryId: 'e1', value: 5 }, { deviceId: 'phone-7-device' }, 1000) as SongTally[];
			expect(changed[0].votes[voterKey('phone-7-device')]).toBe(5);
		});

		it('counts thumbs up instead of averaging', () => {
			const thumbs = recordSong([], { ...on, voteStyle: 'thumbs' }, entry, null, { cheers: 0 }, 0);
			const next = castVote(thumbs, on, { entryId: 'e1', value: 1 }, voter, 0) as SongTally[];
			expect(next[0].votes[voterKey(voter.deviceId)]).toBe(5);
			expect(crowdResult(next[0])).toEqual({ value: 1, count: 1 });
		});
	});
});
