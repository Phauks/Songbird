import { describe, expect, it } from 'vitest';
import { DEFAULT_PARTY, parsePartySettings, ranked, standingsBetweenSongs, upgradeParty } from './settings.ts';

describe('party settings', () => {
	it('starts with Party games off, so nothing changes until the host turns it on', () => {
		expect(DEFAULT_PARTY.on).toBe(false);
		expect(ranked(DEFAULT_PARTY)).toBe(false);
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
