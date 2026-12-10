import { describe, expect, it } from 'vitest';
import { handleSocketText } from '../room/hub.ts';
import type { LiveScoring, SingerScore, SongScore } from '../singing/live-score.ts';
import { emptyRoom, READY_SECONDS, SCORE_SECONDS, type QueueEntry, type RoomState } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import {
	BATTLE_CARD_SECONDS,
	battleEntry,
	battleLead,
	battleOutcome,
	battleRules,
	CHALLENGE_SECONDS,
	battleMics,
	challengeable,
	makeBattle,
	nextBattle,
	plainEntry,
	type Battle
} from './battle.ts';
import { recordSong, VOTE_SECONDS, type SongTally } from './tally.ts';
import { DEFAULT_PARTY } from './settings.ts';
import { playedMix } from './locks.ts';

/** The extras that used to start on: leaderboard, crowd vote and awards. */
const ALL_ON = { ...DEFAULT_PARTY, leaderboard: true, vote: true, awards: true };

let n = 0;
const ctx = (extra: Record<string, unknown> = {}) => ({ now: 1000, newId: () => `id${++n}`, ...extra });
const apply = (state: RoomState, message: Parameters<typeof applyMessage>[1], role: 'admin' | 'guest' = 'admin', extra = {}) => {
	const out = applyMessage(state, message, role, ctx(extra));
	if (out.kind !== 'state') throw new Error(`expected state, got ${JSON.stringify(out)}`);
	return out.state;
};

const entry = (over: Partial<QueueEntry> = {}): QueueEntry => ({ id: 'e1', song: DEMO_SONGS[0], singer: 'Ana', round: 0, addedAt: 0, ...over });
const singer = (name: string, total: number, pitch = 0.8): SingerScore => ({
	singer: name,
	micId: 'm',
	total,
	pitch,
	timing: 0.8,
	steadiness: 0.8,
	bonus: 0,
	onset: 0,
	vibratoSeconds: 0,
	longNotes: 0,
	longNotesHeld: 0,
	notesInTune: 0,
	noteCount: 0,
	lines: []
});
const party = { ...ALL_ON, battle: true };

/** Records a battle song with these scores (by singer name) into the tally. */
function sing(tally: SongTally[], battle: Battle, scores: Record<string, number>, id: string, now = 0, cheers = 0): SongTally[] {
	const e = battleEntry(entry({ id }), battle);
	const score: SongScore = { entryId: id, title: 't', artist: 'a', at: now, singers: Object.entries(scores).map(([name, total]) => singer(name, total)) };
	return recordSong(tally, party, e, score, { cheers }, now);
}

describe('battle rules', () => {
	it('needs 2 to 4 different singers', () => {
		const rules = { format: 'side', judge: 'score', rounds: 1 } as const;
		expect(makeBattle('b', ['Ana'], rules)).toBeNull();
		expect(makeBattle('b', ['Ana', 'ana '], rules)).toBeNull();
		expect(makeBattle('b', ['Ana', 'Ben', 'Cy', 'Dee', 'Eve'], rules)).toBeNull();
		expect(makeBattle('b', ['Ana', ' Ben'], rules)).toMatchObject({ singers: ['Ana', 'Ben'], round: 1, turn: 0 });
	});

	it('lets cheers judge only Take turns, since side by side singers share one song', () => {
		expect(battleRules({ format: 'side', judge: 'cheers', rounds: 1 }).judge).toBe('score');
		expect(battleRules({ format: 'turns', judge: 'cheers', rounds: 1 }).judge).toBe('cheers');
	});

	it('puts everyone on the song side by side, or one singer per turn on the shorter version', () => {
		const side = makeBattle('b', ['Ana', 'Ben'], { format: 'side', judge: 'score', rounds: 1 })!;
		const both = battleEntry(entry({ cast: [['a']] }), side);
		expect(both).toMatchObject({ singer: 'Ana', partners: ['Ben'] });
		expect(both.cast).toBeUndefined();
		const turns = { ...side, format: 'turns' as const, turn: 1 };
		const e = battleEntry(entry({ partners: ['Ben'] }), turns);
		expect(e).toMatchObject({ singer: 'Ben', length: 'shorter' });
		expect(e.partners).toBeUndefined();
		expect(plainEntry(e)).toMatchObject({ singer: 'Ana' });
		expect(plainEntry(e).battle).toBeUndefined();
	});

	it('judges side by side by score, with ties to the higher share in tune', () => {
		const battle = makeBattle('b', ['Ana', 'Ben'], { format: 'side', judge: 'score', rounds: 1 })!;
		const tally = sing([], battle, { Ana: 82, Ben: 87 }, 's1');
		const outcome = battleOutcome(tally, 'b', 0)!;
		expect(outcome).toMatchObject({ done: true, winner: 'Ben', wins: [0, 1] });
	});

	it('gives Take turns a song per singer, then judges', () => {
		const battle = makeBattle('b', ['Ana', 'Ben'], { format: 'turns', judge: 'score', rounds: 1 })!;
		let tally = sing([], battle, { Ana: 90 }, 't1');
		expect(nextBattle(tally, battle)).toMatchObject({ turn: 1, round: 1 });
		expect(battleOutcome(tally, 'b', 0)).toMatchObject({ done: false, winner: null, rounds: [] });
		tally = sing(tally, { ...battle, turn: 1 }, { Ben: 70 }, 't2');
		expect(nextBattle(tally, { ...battle, turn: 1 })).toBeNull();
		expect(battleOutcome(tally, 'b', 0)).toMatchObject({ done: true, winner: 'Ana' });
	});

	it('stops a Best of 3 once someone has won two rounds when judged by score', () => {
		const battle = makeBattle('b', ['Ana', 'Ben'], { format: 'side', judge: 'score', rounds: 3 })!;
		let tally = sing([], battle, { Ana: 90, Ben: 80 }, 'r1');
		expect(nextBattle(tally, battle)).toMatchObject({ round: 2 });
		tally = sing(tally, { ...battle, round: 2 }, { Ana: 91, Ben: 80 }, 'r2');
		expect(nextBattle(tally, { ...battle, round: 2 })).toBeNull();
		expect(battleOutcome(tally, 'b', 0)).toMatchObject({ done: true, winner: 'Ana', wins: [2, 0] });
	});

	it('waits for votes before naming a crowd-judged winner, and counts each singer apart', () => {
		const battle = makeBattle('b', ['Ana', 'Ben'], { format: 'side', judge: 'vote', rounds: 1 })!;
		let tally = sing([], battle, { Ana: 90, Ben: 80 }, 'v1', 0);
		expect(tally[0].voteUntil).toBe(VOTE_SECONDS * 1000);
		tally = [{ ...tally[0], votes: { p1: 5, 'p1.1': 5, 'p2.0': 3, 'p2.1': 5 } }];
		expect(battleOutcome(tally, 'b', 1000)).toMatchObject({ voting: true, winner: null });
		const after = battleOutcome(tally, 'b', VOTE_SECONDS * 1000)!;
		expect(after).toMatchObject({ voting: false, winner: 'Ben' });
		expect(after.rounds[0].marks[0].crowd).toEqual({ value: 3, count: 1 });
	});

	it('gives the winner card its time after the last song only', () => {
		const battle = makeBattle('b', ['Ana', 'Ben'], { format: 'turns', judge: 'score', rounds: 1 })!;
		const tally = sing([], battle, { Ana: 90 }, 't1');
		expect(battleLead(tally, battleEntry(entry(), battle), true, VOTE_SECONDS, SCORE_SECONDS)).toBe(0);
		const last = { ...battle, turn: 1 };
		const done = sing(tally, last, { Ben: 80 }, 't2');
		expect(battleLead(done, battleEntry(entry(), last), false, VOTE_SECONDS, SCORE_SECONDS)).toBe(BATTLE_CARD_SECONDS * 1000);
		expect(battleLead(done, battleEntry(entry(), { ...last, judge: 'vote' }), true, VOTE_SECONDS, SCORE_SECONDS)).toBe(
			(VOTE_SECONDS + 5 - SCORE_SECONDS) * 1000
		);
	});

	it('plans each singer a mic and warns when a wired mic meets a phone', () => {
		const battle = makeBattle('b', ['Ana', 'Ben'], { format: 'side', judge: 'score', rounds: 1 })!;
		const wired = { id: 'w1', label: '', kind: 'wired' as const, singer: null, delay: 0.04 };
		const phone = { id: 'p1', label: '', kind: 'phone' as const, singer: 'Ben', deviceId: 'd', delay: null };
		const { plan, mixed } = battleMics([wired, { ...wired, id: 'w2' }, phone], entry(), battle);
		expect(plan.map((p) => p.mic?.id)).toEqual(['w1', 'p1']);
		expect(mixed).toBe(true);
		expect(battleMics([wired, { ...wired, id: 'w2' }], entry(), battle).plan.map((p) => p.mic?.id)).toEqual(['w1', 'w2']);
		expect(battleMics([wired], entry(), { ...battle, format: 'turns' }).plan.map((p) => p.mic?.id)).toEqual(['w1', 'w1']);
	});

	it('lists people a phone can challenge, without the phone itself', () => {
		expect(challengeable([entry({ partners: ['Ben'] }), entry({ singer: 'ana' }), entry({ singer: 'Cy' })], 'Ana')).toEqual(['Ben', 'Cy']);
	});
});

function battleRoom(): RoomState {
	let state = apply(emptyRoom('ABCD'), { type: 'party', party: { leaderboard: true, vote: true, awards: true, battle: true } });
	state = apply(state, { type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' }, 'guest', { sender: 'Ana', deviceId: 'phone-ana-1' });
	return apply(state, { type: 'enqueue', song: DEMO_SONGS[1], singer: 'Cy' }, 'guest', { sender: 'Cy', deviceId: 'phone-cy-1' });
}

describe('battles in the room', () => {
	it('needs Battle picked as the game', () => {
		let state = apply(emptyRoom('ABCD'), { type: 'party', party: { leaderboard: true, vote: true, awards: true } });
		state = apply(state, { type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' });
		const out = applyMessage(state, { type: 'battle', entryId: state.queue[0].id, battle: { singers: ['Ana', 'Ben'], format: 'side', judge: 'score', rounds: 1 } }, 'admin', ctx());
		expect(out).toEqual({ kind: 'error', reason: 'battles-off' });
	});

	it('lets the host make a queued song a battle and end it', () => {
		const state = battleRoom();
		const id = state.queue[0].id;
		const battle = apply(state, { type: 'battle', entryId: id, battle: { singers: ['Ana', 'Ben'], format: 'side', judge: 'score', rounds: 1 } });
		expect(battle.queue[0]).toMatchObject({ singer: 'Ana', partners: ['Ben'], battle: { singers: ['Ana', 'Ben'] } });
		const ended = apply(battle, { type: 'battle', entryId: id, battle: null });
		expect(ended.queue[0].battle).toBeUndefined();
		expect(ended.queue[0].partners).toBeUndefined();
		expect(applyMessage(state, { type: 'battle', entryId: id, battle: { singers: ['Ana', 'ana'], format: 'side', judge: 'score', rounds: 1 } }, 'admin', ctx())).toEqual({
			kind: 'error',
			reason: 'battle-singers'
		});
	});

	it('runs a challenge from one phone to another', () => {
		const state = battleRoom();
		const id = state.queue[0].id;
		const ana = { sender: 'Ana', deviceId: 'phone-ana-1' };
		expect(applyMessage(state, { type: 'challenge', entryId: id, to: 'Ana' }, 'guest', ctx(ana))).toEqual({ kind: 'error', reason: 'challenge-self' });
		expect(applyMessage(state, { type: 'challenge', entryId: id, to: 'Ben' }, 'guest', ctx({ sender: 'Cy', deviceId: 'phone-cy-1' }))).toEqual({
			kind: 'error',
			reason: 'own-songs-only'
		});
		const asked = apply(state, { type: 'challenge', entryId: id, to: 'Ben' }, 'guest', ana);
		const challenge = asked.challenges[0];
		expect(challenge).toMatchObject({ from: 'Ana', to: 'Ben', entryId: id });
		expect(applyMessage(asked, { type: 'answerChallenge', challengeId: challenge.id, accept: true }, 'guest', ctx({ sender: 'Cy' }))).toEqual({
			kind: 'error',
			reason: 'not-for-you'
		});
		const accepted = apply(asked, { type: 'answerChallenge', challengeId: challenge.id, accept: true }, 'guest', { sender: 'Ben' });
		expect(accepted.challenges).toEqual([]);
		expect(accepted.queue[0]).toMatchObject({ singer: 'Ana', partners: ['Ben'], battle: { format: 'side', judge: 'score' } });
		// Turned down or lapsed challenges change nothing.
		const declined = apply(asked, { type: 'answerChallenge', challengeId: challenge.id, accept: false }, 'guest', { sender: 'Ben' });
		expect(declined.queue[0].battle).toBeUndefined();
		const late = applyMessage(asked, { type: 'answerChallenge', challengeId: challenge.id, accept: true }, 'guest', ctx({ sender: 'Ben', now: 1000 + CHALLENGE_SECONDS * 1000 }));
		expect(late).toEqual({ kind: 'error', reason: 'no-challenge' });
	});

	it('honours the host switch for phone challenges', () => {
		const state = apply(battleRoom(), { type: 'party', party: { challenges: false } });
		const out = applyMessage(state, { type: 'challenge', entryId: state.queue[0].id, to: 'Ben' }, 'guest', ctx({ sender: 'Ana', deviceId: 'phone-ana-1' }));
		expect(out).toEqual({ kind: 'error', reason: 'challenges-off' });
	});

	it('holds the guide vocals when a battle starts, even without the leaderboard, and leaves the tempo to the host', () => {
		let state = apply(battleRoom(), { type: 'party', party: { leaderboard: false } });
		state = apply(state, { type: 'mix', mix: { tempo: 0.9, vocals: 30 } });
		expect(state.mix).toMatchObject({ tempo: 0.9, vocals: 30 });
		state = apply(state, { type: 'battle', entryId: state.queue[0].id, battle: { singers: ['Ana', 'Ben'], format: 'side', judge: 'score', rounds: 1 } });
		state = apply(state, { type: 'next' });
		// The battle plays with no guide vocals; the host's own level is kept for the songs after it (locks.ts).
		expect(playedMix(state)).toMatchObject({ tempo: 0.9, vocals: 0 });
		expect(state.playback?.rate).toBe(0.9);
		expect(state.mix).toMatchObject({ tempo: 0.9, vocals: 30 });
	});

	it('puts the next turn at the front of the queue when a turn ends, and waits for the winner card after the last', () => {
		let state = battleRoom();
		state = apply(state, { type: 'battle', entryId: state.queue[0].id, battle: { singers: ['Ana', 'Ben'], format: 'turns', judge: 'score', rounds: 1 } });
		state = apply(state, { type: 'next' });
		expect(state.nowPlaying).toMatchObject({ singer: 'Ana' });
		const scoring = {
			finish: (e: QueueEntry, at: number): SongScore => ({ entryId: e.id, title: 't', artist: 'a', at, singers: [singer(e.singer, e.singer === 'Ana' ? 90 : 70)] })
		} as unknown as LiveScoring;
		const hub = (s: RoomState, now: number) =>
			handleSocketText(s, JSON.stringify({ type: 'next' }), { role: 'admin' }, { now, newId: () => `n${++n}`, listeners: 0, scoring, party: { cheers: () => 0, fair: () => null } }).state!;
		state = hub(state, 5000);
		expect(state.nowPlaying).toMatchObject({ singer: 'Ben', battle: { turn: 1 } });
		expect(state.queue[0].singer).toBe('Cy');
		const before = state;
		state = hub(state, 9000);
		expect(state.nowPlaying?.singer).toBe('Cy');
		expect(battleOutcome(state.tally, before.nowPlaying!.battle!.id, 9000)).toMatchObject({ done: true, winner: 'Ana' });
		// Scored, so the score card's seconds already cover the winner card.
		expect(state.playback!.startedAt).toBe(9000 + (READY_SECONDS + Math.max(SCORE_SECONDS, BATTLE_CARD_SECONDS)) * 1000 + 6000);
	});

	it('takes one vote per singer on a side by side battle song', () => {
		let state = apply(battleRoom(), { type: 'party', party: { battleJudge: 'vote', vote: false } });
		state = apply(state, { type: 'battle', entryId: state.queue[0].id, battle: { singers: ['Ana', 'Ben'], format: 'side', judge: 'vote', rounds: 1 } });
		state = apply(state, { type: 'next' });
		state = handleSocketText(state, JSON.stringify({ type: 'next' }), { role: 'admin' }, { now: 5000, newId: () => 'q', listeners: 0 }).state!;
		const entryId = state.tally[0].entryId;
		const voter = { sender: 'Dee', deviceId: 'phone-dee-1', now: 6000 };
		expect(applyMessage(state, { type: 'vote', entryId, value: 4 }, 'guest', ctx(voter))).toEqual({ kind: 'error', reason: 'pick-a-singer' });
		state = apply(state, { type: 'vote', entryId, value: 4, singer: 1 }, 'guest', voter);
		expect(Object.keys(state.tally[0].votes)).toHaveLength(1);
		expect(applyMessage(state, { type: 'vote', entryId, value: 4, singer: 0 }, 'guest', ctx({ ...voter, sender: 'Ben' }))).toEqual({ kind: 'error', reason: 'own-song' });
	});
});
