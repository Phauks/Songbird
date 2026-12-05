import { describe, expect, it } from 'vitest';
import { BAR_PLACES, cardHome, CARDS, parsePlace, PLACE_CARDS, PLACES, placeOf, SETTINGS_CARDS } from './places.ts';

describe('host places', () => {
	it('puts every card in exactly one place or in Settings', () => {
		const placed = [...PLACES.flatMap((place) => PLACE_CARDS[place]), ...SETTINGS_CARDS];
		expect([...placed].sort()).toEqual([...CARDS].sort());
		expect(new Set(placed).size).toBe(placed.length);
	});

	it('finds the place of a card', () => {
		expect(placeOf('queue')).toBe('tonight');
		expect(placeOf('stageLook')).toBe('tv');
		expect(placeOf('history')).toBe('songs');
		expect(placeOf('mix')).toBe('sound');
		expect(placeOf('computerMics')).toBe('sound');
		expect(cardHome('audioProcessing')).toBe('settings');
	});

	it('opens Settings for the rented GPU and a place for the rest', () => {
		expect(cardHome('rentedGpu')).toBe('settings');
		expect(cardHome('languages')).toBe('settings');
		expect(cardHome('queue')).toBe('tonight');
	});

	it('reads a saved place and falls back to Tonight', () => {
		expect(parsePlace('sound')).toBe('sound');
		expect(parsePlace('nope')).toBe('tonight');
		expect(parsePlace(null)).toBe('tonight');
	});

	it('keeps Tonight first on the phone bar', () => {
		expect(BAR_PLACES[0]).toBe('tonight');
		expect(BAR_PLACES.every((place) => PLACES.includes(place))).toBe(true);
	});
});
