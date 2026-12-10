import { describe, expect, it } from 'vitest';
import { handleSocketText } from '../room/hub.ts';
import { emptyRoom, leadBeforeNext, READY_SECONDS, upgradeRoom, type RoomState } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import { parsePartySettings, partyOn, STANDINGS_SECONDS } from './settings.ts';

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

	it('holds nothing in the mixer: a contest plays the mix, tempo and key the host set', () => {
		// Trevor, 2026-12-10: "games should not lock tempo and key", then "remove all locks".
		let state = apply(emptyRoom('ABCD'), { type: 'mix', mix: { tempo: 0.8, key: 2, vocals: 30 } });
		state = apply(state, { type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' });
		state = apply(state, { type: 'next' });
		expect(state.playback?.rate).toBe(0.8);
		// Every contest starts during the song: the mix and the playback stay as they are.
		const now = state.playback!.startedAt + 20_000;
		const ranked = applyMessage(state, { type: 'party', party: { leaderboard: true, teams: true, king: true } }, 'admin', ctx({ now }));
		if (ranked.kind !== 'state') throw new Error('expected a state');
		expect(ranked.state.playback).toEqual(state.playback);
		expect(ranked.state.mix).toEqual(state.mix);
		// The host changes all three during the contest, and the room takes them.
		state = apply(ranked.state, { type: 'mix', mix: { tempo: 1.1, key: -1, vocals: 60 } });
		expect(state.playback?.rate).toBe(1.1);
		expect(state.mix).toMatchObject({ tempo: 1.1, key: -1, vocals: 60 });
	});

	it('has no fairness switches any more', () => {
		expect(parsePartySettings({ sameSpeed: true })).toBeNull();
		expect(parsePartySettings({ noGuide: true })).toBeNull();
		const party = upgradeRoom({ code: 'ABCD', party: { sameSpeed: true, noGuide: true, leaderboard: true } as never }).party;
		expect(party).not.toHaveProperty('sameSpeed');
		expect(party).not.toHaveProperty('noGuide');
		expect(party.leaderboard).toBe(true);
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
