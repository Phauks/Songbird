import { describe, expect, it } from 'vitest';
import { BAR_PLACES, CARDS, findSettings, foldText, parsePlace, PLACE_CARDS, PLACES, placeOf, stepPlace, type SettingWords } from './places.ts';

describe('host places', () => {
	it('puts every card in exactly one place', () => {
		const placed = PLACES.flatMap((place) => PLACE_CARDS[place]);
		expect([...placed].sort()).toEqual([...CARDS].sort());
		expect(new Set(placed).size).toBe(placed.length);
	});

	it('finds the place of a card', () => {
		expect(placeOf('queue')).toBe('tonight');
		expect(placeOf('stageLook')).toBe('tv');
		expect(placeOf('rentedGpu')).toBe('setup');
	});

	it('reads a saved place and falls back to Tonight', () => {
		expect(parsePlace('sound')).toBe('sound');
		expect(parsePlace('nope')).toBe('tonight');
		expect(parsePlace(null)).toBe('tonight');
	});

	it('steps through places and wraps round', () => {
		expect(stepPlace('tonight', 1)).toBe('songs');
		expect(stepPlace('tonight', -1)).toBe('setup');
		expect(stepPlace('setup', 1)).toBe('tonight');
	});

	it('keeps Tonight first on the phone bar', () => {
		expect(BAR_PLACES[0]).toBe('tonight');
		expect(BAR_PLACES.every((place) => PLACES.includes(place))).toBe(true);
	});
});

describe('setting search', () => {
	const index: SettingWords[] = [
		{ card: 'stageLook', words: ['Stage look', 'Background look', 'Prefer music videos'] },
		{ card: 'reading', words: ['Lyrics and reading', 'Font', 'Quick presets'] },
		{ card: 'tvDisplay', words: ['TV display', 'Show the notes lane'] },
		{ card: 'languages', words: ['Idiomas', 'Pantalla de música'] }
	];

	it('folds case and accents', () => {
		expect(foldText('  Música  Pantalla ')).toBe('musica pantalla');
	});

	it('finds nothing for an empty box', () => {
		expect(findSettings(index, '   ')).toEqual([]);
	});

	it('finds a setting inside a card and names its place', () => {
		expect(findSettings(index, 'videos')).toEqual([{ card: 'stageLook', place: 'tv', label: 'Prefer music videos', inside: true }]);
	});

	it('puts a card title before a setting inside a card', () => {
		const found = findSettings(index, 'look');
		expect(found.map((match) => match.card)).toEqual(['stageLook']);
		expect(found[0]).toMatchObject({ label: 'Stage look', inside: false });
		const display = findSettings(index, 'display');
		expect(display[0].card).toBe('tvDisplay');
	});

	it('needs every word typed, in any order', () => {
		expect(findSettings(index, 'lane notes').map((match) => match.card)).toEqual(['tvDisplay']);
		expect(findSettings(index, 'lane font')).toEqual([]);
	});

	it('matches without accents', () => {
		expect(findSettings(index, 'musica').map((match) => match.card)).toEqual(['languages']);
	});

	it('ranks a match at a word start before one in the middle', () => {
		const words: SettingWords[] = [
			{ card: 'facts', words: ['Song facts', 'Refresh'] },
			{ card: 'even', words: ['Even out song volume', 'Fresh start'] }
		];
		expect(findSettings(words, 'fresh').map((match) => match.card)).toEqual(['even', 'facts']);
	});

	it('stops at the limit', () => {
		const many: SettingWords[] = CARDS.map((card) => ({ card, words: [`Card ${card}`] }));
		expect(findSettings(many, 'card', 3)).toHaveLength(3);
	});
});
