import { describe, expect, it } from 'vitest';
import { ALL_PLACES, BAR_PLACES, CARDS, parsePlace, PLACE_CARDS, PLACE_GROUPS, PLACES, placeOf } from './places.ts';

describe('host places', () => {
	it('puts every card in exactly one place', () => {
		const placed = PLACES.flatMap((place) => PLACE_CARDS[place]);
		expect([...placed].sort()).toEqual([...CARDS].sort());
		expect(new Set(placed).size).toBe(placed.length);
	});

	it('groups every place once, in the menu\'s order', () => {
		expect(PLACE_GROUPS.flat()).toEqual([...PLACES]);
		expect(PLACE_GROUPS.every((group) => group.length > 0)).toBe(true);
	});

	it('finds the place of a card', () => {
		expect(placeOf('queue')).toBe('queue');
		expect(placeOf('stageLook')).toBe('tv');
		expect(placeOf('history')).toBe('songs');
		expect(placeOf('charts')).toBe('discover');
		expect(placeOf('mix')).toBe('mixer');
		// Queue is only the queue; the player moved into Mixer and the mics have their own place
		// (Trevor, 2026-12-06).
		expect(PLACE_CARDS.queue).toEqual(['queue']);
		expect(placeOf('nowPlaying')).toBe('mixer');
		expect(placeOf('keyTempo')).toBe('mixer');
		expect(placeOf('mics')).toBe('mics');
		expect(placeOf('singerDevices')).toBe('mics');
		// Mics and speakers is one place of sections (Trevor, 2026-12-10): Mic setup and Speaker tone
		// came from Settings, and the devices that play the song are listed here.
		expect(PLACE_CARDS.mics).toEqual(['mics', 'computerMics', 'singerDevices', 'speakers', 'soundSettings']);
		expect(PLACE_CARDS.tv).toEqual(['screens', 'tvDisplay', 'stageLook', 'guestPhotos', 'reading', 'facts']);
		expect(placeOf('guestPhotos')).toBe('tv');
		expect(PLACE_CARDS.tv[0]).toBe('screens');
		expect(placeOf('suggestions')).toBe('settings');
		expect(placeOf('about')).toBe('settings');
		expect(PLACE_CARDS.settings.indexOf('sideMenu')).toBe(PLACE_CARDS.settings.indexOf('languages') + 1);
	});

	it('keeps only live controls on Mixer and set-once settings in Settings', () => {
		expect(PLACE_CARDS.mixer).toEqual(['nowPlaying', 'whoSings', 'parts', 'mix', 'keyTempo']);
		expect(PLACE_CARDS.settings.slice(0, 2)).toEqual(['trims', 'queueSettings']);
		expect(placeOf('computerMics')).toBe('mics');
		expect(placeOf('soundSettings')).toBe('mics');
		expect(placeOf('trims')).toBe('settings');
		expect(placeOf('rentedGpu')).toBe('settings');
		expect(PLACE_CARDS.settings[2]).toBe('lyricsSettings');
	});

	it('keeps Games to a section per game and extra, fairness and standings, with Pitch and scoring in Settings', () => {
		// Games layout mockup, 2026-12-10: every game and extra is a section with its own switch, and
		// Pitch and scoring is set once, so it is a Settings section.
		expect(PLACE_CARDS.games).toEqual(['battle', 'roulette', 'teams', 'king', 'leaderboard', 'crowdVote', 'twists', 'awards', 'fairness', 'standings']);
		expect(placeOf('twists')).toBe('games');
		expect(placeOf('scoring')).toBe('settings');
	});

	it('reads a saved place and falls back to Queue', () => {
		expect(parsePlace('mixer')).toBe('mixer');
		expect(parsePlace('nope')).toBe('queue');
		expect(parsePlace(null)).toBe('queue');
	});

	it('keeps Queue first on the phone bar, with Discover after Songs and Mics behind More', () => {
		expect(BAR_PLACES).toEqual(['queue', 'songs', 'discover', 'mixer']);
		expect(PLACES.indexOf('mics')).toBe(PLACES.indexOf('mixer') + 1);
		expect(PLACES.indexOf('discover')).toBe(PLACES.indexOf('songs') + 1);
		expect(BAR_PLACES).toContain('discover');
		expect(BAR_PLACES.every((place) => ALL_PLACES.includes(place))).toBe(true);
	});

	it('opens Help like any other place, outside the main list of the menu', () => {
		expect(ALL_PLACES).toContain('help');
		expect((PLACES as readonly string[]).includes('help')).toBe(false);
		expect(PLACE_CARDS.help).toEqual([]);
		expect(parsePlace('help')).toBe('help');
	});
});
