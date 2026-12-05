import { describe, expect, it } from 'vitest';
import { battlesOn, DEFAULT_PARTY, judgeNeedsVotes, parsePartySettings, ranked, standingsBetweenSongs, standingsShown, upgradeParty } from './settings.ts';

describe('party settings', () => {
	it('starts with Party games off, so nothing changes until the host turns it on', () => {
		expect(DEFAULT_PARTY.on).toBe(false);
		expect(ranked(DEFAULT_PARTY)).toBe(false);
	});

	it('shows standings only while a game with a leaderboard, teams or a crown is on', () => {
		expect(standingsShown(DEFAULT_PARTY)).toBe(false);
		expect(standingsShown({ ...DEFAULT_PARTY, on: true, leaderboard: true })).toBe(true);
		expect(standingsShown({ ...DEFAULT_PARTY, on: false, leaderboard: true })).toBe(false);
		expect(standingsShown({ ...DEFAULT_PARTY, on: true, leaderboard: false, game: 'teams' })).toBe(true);
		expect(standingsShown({ ...DEFAULT_PARTY, on: true, leaderboard: false, game: 'king' })).toBe(true);
		expect(standingsShown({ ...DEFAULT_PARTY, on: true, leaderboard: false, game: 'none' })).toBe(false);
	});

	it('takes known switches and picks, and drops a message with anything else', () => {
		expect(parsePartySettings({ on: true, rankBy: 'top3', show: 0 })).toEqual({ on: true, rankBy: 'top3', show: 0 });
		expect(parsePartySettings({ on: 'yes' })).toBeNull();
		expect(parsePartySettings({ rankBy: 'loudest' })).toBeNull();
		expect(parsePartySettings({ show: 4 })).toBeNull();
		expect(parsePartySettings({ sneaky: true })).toBeNull();
		expect(parsePartySettings({})).toBeNull();
		expect(parsePartySettings([true])).toBeNull();
	});

	it('reads saved settings, keeping what is valid', () => {
		expect(upgradeParty(undefined)).toEqual(DEFAULT_PARTY);
		expect(upgradeParty({ on: true, score: 'placings', rankBy: 'nope' })).toEqual({ ...DEFAULT_PARTY, on: true, score: 'placings' });
	});

	it('takes the battle game and its defaults, and knows which judges need votes', () => {
		expect(parsePartySettings({ game: 'battle', battleFormat: 'turns', battleJudge: 'cheers', battleRounds: 3, challenges: false })).toEqual({
			game: 'battle',
			battleFormat: 'turns',
			battleJudge: 'cheers',
			battleRounds: 3,
			challenges: false
		});
		expect(parsePartySettings({ battleRounds: 2 })).toBeNull();
		expect(parsePartySettings({ game: 'roulette', spinWhat: 'partner', passes: 3, spinWhen: 'third', mystery: true })).not.toBeNull();
		expect(parsePartySettings({ passes: 4 })).toBeNull();
		expect(parsePartySettings({ battleFormat: 'duel' })).toBeNull();
		expect(battlesOn({ ...DEFAULT_PARTY, game: 'battle' })).toBe(false);
		expect(battlesOn({ ...DEFAULT_PARTY, on: true, game: 'battle' })).toBe(true);
		expect(judgeNeedsVotes({ judge: 'half' })).toBe(true);
		expect(judgeNeedsVotes({ judge: 'score' })).toBe(false);
		expect(judgeNeedsVotes(undefined)).toBe(false);
	});

	it('ranks songs only with Party games and the leaderboard both on', () => {
		expect(ranked({ ...DEFAULT_PARTY, on: true })).toBe(true);
		expect(ranked({ ...DEFAULT_PARTY, on: true, leaderboard: false })).toBe(false);
	});

	it('shows the leaderboard between songs only once there is something to show', () => {
		const on = { ...DEFAULT_PARTY, on: true };
		expect(standingsBetweenSongs(on, 0)).toBe(false);
		expect(standingsBetweenSongs(on, 1)).toBe(true);
		expect(standingsBetweenSongs({ ...on, between: false }, 1)).toBe(false);
		expect(standingsBetweenSongs(DEFAULT_PARTY, 1)).toBe(false);
	});
});
