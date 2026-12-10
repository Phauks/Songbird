import { describe, expect, it } from 'vitest';
import { handleSocketText } from '../room/hub.ts';
import { emptyRoom, leadBeforeNext, READY_SECONDS, upgradeRoom, type RoomState } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import { parsePartySettings, partyOn, STANDINGS_SECONDS } from './settings.ts';
import { mixLocks, playedMix } from './locks.ts';

let n = 0;
const ctx = (extra: Record<string, unknown> = {}) => ({ now: 1000, newId: () => `id${++n}`, ...extra });
const apply = (state: RoomState, message: Parameters<typeof applyMessage>[1], role: 'admin' | 'guest' = 'admin', extra = {}) => {
	const out = applyMessage(state, message, role, ctx(extra));
	if (out.kind !== 'state') throw new Error(`expected state, got ${JSON.stringify(out)}`);
	return out.state;
};

function partyRoom(): RoomState {
	let state = apply(emptyRoom('ABCD'), { type: 'party', party: { leaderboard: true, vote: true, awards: true } });
	state = apply(state, { type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' });
	state = apply(state, { type: 'enqueue', song: DEMO_SONGS[1], singer: 'Ben' });
	return apply(state, { type: 'next' });
}

describe('party games in the room', () => {
	it('keeps old rooms working: every game and extra is off and the tally empty', () => {
		const old = upgradeRoom({ code: 'ABCD' });
		expect(partyOn(old.party)).toBe(false);
		expect(old.tally).toEqual([]);
	});

	it('only the host changes party settings, and only phones vote', () => {
		expect(applyMessage(emptyRoom('ABCD'), { type: 'party', party: { leaderboard: true, vote: true, awards: true } }, 'guest', ctx()).kind).toBe('error');
		expect(applyMessage(emptyRoom('ABCD'), { type: 'vote', entryId: 'x', value: 5 }, 'admin', ctx()).kind).toBe('error');
	});

	it('plays the guide vocals at 0 while songs are ranked, and keeps the mix the host set', () => {
		let state = apply(emptyRoom('ABCD'), { type: 'mix', mix: { vocals: 30 } });
		state = apply(state, { type: 'party', party: { leaderboard: true, vote: true, awards: true } });
		expect(state.mix.vocals).toBe(30);
		expect(mixLocks(state)).toEqual({ vocals: true });
		expect(playedMix(state)).toMatchObject({ vocals: 0, drums: state.mix.drums });
		// A change while locked is kept for later, and still not heard.
		state = apply(state, { type: 'mix', mix: { vocals: 40 } });
		expect(state.mix.vocals).toBe(40);
		expect(playedMix(state).vocals).toBe(0);
		// The lock has its own switch.
		state = apply(state, { type: 'party', party: { noGuide: false } });
		expect(mixLocks(state)).toEqual({ vocals: false });
		expect(playedMix(state)).toBe(state.mix);
		// The leaderboard off: no song is ranked, so the host's own mix plays.
		state = apply(state, { type: 'party', party: { noGuide: true, leaderboard: false } });
		expect(playedMix(state)).toBe(state.mix);
	});

	it('never holds the tempo or the key: a contest plays at the tempo and key the host set', () => {
		let state = apply(emptyRoom('ABCD'), { type: 'mix', mix: { tempo: 0.8, key: 2 } });
		state = apply(state, { type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' });
		state = apply(state, { type: 'next' });
		expect(state.playback?.rate).toBe(0.8);
		// Ranking starts during the song: the song keeps its rate and its place.
		const now = state.playback!.startedAt + 20_000;
		const ranked = applyMessage(state, { type: 'party', party: { leaderboard: true, teams: true, king: true } }, 'admin', ctx({ now }));
		if (ranked.kind !== 'state') throw new Error('expected a state');
		expect(ranked.state.playback).toEqual(state.playback);
		expect(playedMix(ranked.state)).toMatchObject({ tempo: 0.8, key: 2, vocals: 0 });
		// The host changes both during the contest, and both are heard.
		state = apply(ranked.state, { type: 'mix', mix: { tempo: 1.1, key: -1 } });
		expect(state.playback?.rate).toBe(1.1);
		expect(playedMix(state)).toMatchObject({ tempo: 1.1, key: -1 });
	});

	it('has no switch for the tempo any more', () => {
		expect(parsePartySettings({ sameSpeed: true })).toBeNull();
		expect(upgradeRoom({ code: 'ABCD', party: { sameSpeed: true, noGuide: false } as never }).party).not.toHaveProperty('sameSpeed');
	});

	it('adds an ended song to the tally with its cheers, then lets other phones vote', () => {
		const state = partyRoom();
		const result = handleSocketText(state, JSON.stringify({ type: 'next' }), { role: 'admin' }, {
			now: 5000,
			newId: () => 'z',
			listeners: 0,
			party: { cheers: () => 4, fair: () => null }
		});
		const tally = result.state!.tally;
		expect(tally).toHaveLength(1);
		expect(tally[0]).toMatchObject({ title: DEMO_SONGS[0].title, cheers: 4, singers: [{ name: 'Ana', score: null }] });
		const voted = applyMessage(result.state!, { type: 'vote', entryId: tally[0].entryId, value: 4 }, 'guest', ctx({ now: 6000, sender: 'Ben', deviceId: 'phone-ben-1' }));
		expect(voted.kind).toBe('state');
		const own = applyMessage(result.state!, { type: 'vote', entryId: tally[0].entryId, value: 5 }, 'guest', ctx({ now: 6000, sender: 'Ana', deviceId: 'phone-ana-1' }));
		expect(own).toEqual({ kind: 'error', reason: 'own-song' });
	});

	it('records nothing while every game and extra is off', () => {
		const state = apply(partyRoom(), { type: 'party', party: { leaderboard: false, vote: false, awards: false } });
		const result = handleSocketText(state, JSON.stringify({ type: 'next' }), { role: 'admin' }, { now: 5000, newId: () => 'z', listeners: 0 });
		expect(result.state!.tally).toEqual([]);
	});

	it('gives the leaderboard its seconds between songs, and the host can reset it', () => {
		const state = partyRoom();
		expect(leadBeforeNext(state)).toBe(READY_SECONDS * 1000);
		const ended = handleSocketText(state, JSON.stringify({ type: 'next' }), { role: 'admin' }, { now: 5000, newId: () => 'z', listeners: 0 }).state!;
		expect(leadBeforeNext({ ...ended, nowPlaying: state.nowPlaying })).toBe((READY_SECONDS + STANDINGS_SECONDS) * 1000);
		expect(apply(ended, { type: 'partyReset' }).tally).toEqual([]);
	});
});
