import { describe, expect, it } from 'vitest';
import { ALL_PLACES, BAR_PLACES, CARDS, parsePlace, PLACE_CARDS, PLACES, placeOf } from './places.ts';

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
		// Room holds what plays now and next; the cards around it moved (Trevor, 2026-12-05).
		expect(placeOf('singerDevices')).toBe('sound');
		expect(placeOf('guestPhotos')).toBe('tv');
		expect(PLACE_CARDS.tonight).toEqual(['nowPlaying', 'whoSings', 'parts', 'queue']);
		expect(placeOf('audioProcessing')).toBe('settings');
		expect(placeOf('suggestions')).toBe('settings');
		expect(placeOf('about')).toBe('settings');
	});

	it('keeps only live controls on Sound and every set-once setting in Settings', () => {
		expect(PLACE_CARDS.sound).toEqual(['mix', 'singerDevices']);
		expect(PLACE_CARDS.settings.slice(0, 4)).toEqual(['soundSettings', 'computerMics', 'trims', 'queueSettings']);
		expect(placeOf('computerMics')).toBe('settings');
		expect(placeOf('trims')).toBe('settings');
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
		expect(BAR_PLACES.every((place) => ALL_PLACES.includes(place))).toBe(true);
	});

	it('opens Help like any other place, outside the main list of the menu', () => {
		expect(ALL_PLACES).toContain('help');
		expect((PLACES as readonly string[]).includes('help')).toBe(false);
		expect(PLACE_CARDS.help).toEqual([]);
		expect(parsePlace('help')).toBe('help');
	});
});
