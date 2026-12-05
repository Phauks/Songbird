import { describe, expect, it } from 'vitest';
import { BAR_PLACES, CARDS, parsePlace, PLACE_CARDS, PLACES, placeOf } from './places.ts';

describe('host places', () => {
	it('puts every card in exactly one place', () => {
		const placed = PLACES.flatMap((place) => PLACE_CARDS[place]);
		expect([...placed].sort()).toEqual([...CARDS].sort());
		expect(new Set(placed).size).toBe(placed.length);
	});

	it('finds the place of a card', () => {
		expect(placeOf('queue')).toBe('tonight');
		expect(placeOf('stageLook')).toBe('tv');
		expect(placeOf('history')).toBe('songs');
		expect(placeOf('charts')).toBe('discover');
		expect(placeOf('mix')).toBe('sound');
		expect(placeOf('computerMics')).toBe('sound');
		expect(placeOf('audioProcessing')).toBe('settings');
		expect(placeOf('suggestions')).toBe('settings');
	});

	it('starts Settings with Languages', () => {
		expect(PLACE_CARDS.settings[0]).toBe('languages');
		expect(placeOf('rentedGpu')).toBe('settings');
	});

	it('reads a saved place and falls back to Tonight', () => {
		expect(parsePlace('sound')).toBe('sound');
		expect(parsePlace('nope')).toBe('tonight');
		expect(parsePlace(null)).toBe('tonight');
	});

	it('keeps Tonight first on the phone bar, with Discover after Songs', () => {
		expect(BAR_PLACES[0]).toBe('tonight');
		expect(PLACES.indexOf('discover')).toBe(PLACES.indexOf('songs') + 1);
		expect(BAR_PLACES).toContain('discover');
		expect(BAR_PLACES.every((place) => PLACES.includes(place))).toBe(true);
	});
});
