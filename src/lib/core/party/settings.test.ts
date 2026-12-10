import { describe, expect, it } from 'vitest';
import { battlesOn, contests, DEFAULT_PARTY, judgeNeedsVotes, parsePartySettings, partyOn, ranked, standingsBetweenSongs, standingsShown, upgradeParty } from './settings.ts';

/** The extras that used to start on: leaderboard, crowd vote and awards. */
const ALL_ON = { ...DEFAULT_PARTY, leaderboard: true, vote: true, awards: true };

describe('party settings', () => {
	it('starts with every game and extra off, so nothing changes until the host turns one on', () => {
		expect(partyOn(DEFAULT_PARTY)).toBe(false);
		expect(ranked(DEFAULT_PARTY)).toBe(false);
		for (const one of ['battle', 'roulette', 'teams', 'king', 'leaderboard', 'vote', 'awards', 'twists'] as const) {
			expect(partyOn({ ...DEFAULT_PARTY, [one]: true })).toBe(true);
		}
	});

	it('shows standings only while a game with a leaderboard, teams or a crown is on', () => {
		expect(standingsShown(DEFAULT_PARTY)).toBe(false);
		expect(standingsShown({ ...ALL_ON, leaderboard: true })).toBe(true);
		expect(standingsShown({ ...ALL_ON, leaderboard: false, teams: true })).toBe(true);
		expect(standingsShown({ ...ALL_ON, leaderboard: false, king: true })).toBe(true);
		expect(standingsShown({ ...ALL_ON, leaderboard: false })).toBe(false);
		expect(standingsShown({ ...DEFAULT_PARTY, battle: true, roulette: true, twists: true })).toBe(false);
	});

	it('takes known switches and picks, and drops a message with anything else', () => {
		expect(parsePartySettings({ teams: true, rankBy: 'top3', show: 0 })).toEqual({ teams: true, rankBy: 'top3', show: 0 });
		expect(parsePartySettings({ teams: 'yes' })).toBeNull();
		expect(parsePartySettings({ rankBy: 'loudest' })).toBeNull();
		expect(parsePartySettings({ show: 4 })).toBeNull();
		expect(parsePartySettings({ sneaky: true })).toBeNull();
		// The switch for the whole of Games and the one-game pick are gone (Trevor, 2026-12-10).
		expect(parsePartySettings({ on: true })).toBeNull();
		expect(parsePartySettings({ game: 'battle' })).toBeNull();
		expect(parsePartySettings({})).toBeNull();
		expect(parsePartySettings([true])).toBeNull();
	});

	it('reads saved settings, keeping what is valid', () => {
		expect(upgradeParty(undefined)).toEqual(DEFAULT_PARTY);
		expect(upgradeParty({ king: true, score: 'placings', rankBy: 'nope' })).toEqual({ ...DEFAULT_PARTY, king: true, score: 'placings' });
	});

	it('takes the battle game and its defaults, and knows which judges need votes', () => {
		expect(parsePartySettings({ battle: true, battleFormat: 'turns', battleJudge: 'cheers', battleRounds: 3, challenges: false })).toEqual({
			battle: true,
			battleFormat: 'turns',
			battleJudge: 'cheers',
			battleRounds: 3,
			challenges: false
		});
		expect(parsePartySettings({ battleRounds: 2 })).toBeNull();
		expect(parsePartySettings({ roulette: true, spinWhat: 'partner', passes: 3, spinWhen: 'third', mystery: true })).not.toBeNull();
		expect(parsePartySettings({ passes: 4 })).toBeNull();
		expect(parsePartySettings({ battleFormat: 'duel' })).toBeNull();
		expect(battlesOn(DEFAULT_PARTY)).toBe(false);
		expect(battlesOn({ ...DEFAULT_PARTY, battle: true })).toBe(true);
		expect(judgeNeedsVotes({ judge: 'half' })).toBe(true);
		expect(judgeNeedsVotes({ judge: 'score' })).toBe(false);
		expect(judgeNeedsVotes(undefined)).toBe(false);
	});

	it('ranks songs only with the leaderboard on, and runs games together', () => {
		expect(ranked({ ...ALL_ON })).toBe(true);
		expect(ranked({ ...ALL_ON, leaderboard: false })).toBe(false);
		const both = { ...DEFAULT_PARTY, teams: true, king: true, battle: true };
		expect(contests(both)).toBe(true);
		expect(battlesOn(both)).toBe(true);
		expect(contests({ ...DEFAULT_PARTY, battle: true })).toBe(false);
	});

	it('shows the leaderboard between songs only once there is something to show', () => {
		const on = { ...ALL_ON };
		expect(standingsBetweenSongs(on, 0)).toBe(false);
		expect(standingsBetweenSongs(on, 1)).toBe(true);
		expect(standingsBetweenSongs({ ...on, between: false }, 1)).toBe(false);
		expect(standingsBetweenSongs(DEFAULT_PARTY, 1)).toBe(false);
	});
});
