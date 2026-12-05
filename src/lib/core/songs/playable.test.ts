import { describe, expect, it } from 'vitest';
import { isUnplayable, pickReplacement, replacementSearches, withoutRemaster } from './playable.ts';

const old = {
	id: 9997018,
	readable: false,
	title: 'Bohemian Rhapsody (Remastered 2011)',
	duration: 358,
	isrc: 'GBUM71029604',
	artist: { name: 'Queen' },
	album: { title: 'A Night At The Opera (2011 Remaster)' }
};

function hit(id: number, title: string, duration: number, extra: Record<string, unknown> = {}) {
	return { id, readable: true, title, duration, artist: { name: 'Queen' }, ...extra };
}

describe('tracks that no longer play', () => {
	it('spots a track Deezer marks as not readable', () => {
		expect(isUnplayable(old)).toBe(true);
		expect(isUnplayable({ ...old, readable: true })).toBe(false);
		expect(isUnplayable({ id: 1 })).toBe(false);
		expect(isUnplayable(null)).toBe(false);
	});

	it('drops remaster notes from a title', () => {
		expect(withoutRemaster('Bohemian Rhapsody (Remastered 2011)')).toBe('Bohemian Rhapsody');
		expect(withoutRemaster('Purple Rain [2015 Remaster]')).toBe('Purple Rain');
		expect(withoutRemaster('Africa - 2009 Remaster')).toBe('Africa');
		expect(withoutRemaster('Total Eclipse of the Heart')).toBe('Total Eclipse of the Heart');
		expect(withoutRemaster('Waka Waka (This Time for Africa)')).toBe('Waka Waka (This Time for Africa)');
	});

	it('searches for the same song by the same artist', () => {
		expect(replacementSearches(old)).toEqual(['artist:"Queen" track:"Bohemian Rhapsody"', 'Queen Bohemian Rhapsody']);
		expect(replacementSearches({ ...old, title: 'Say "Hi"' })[0]).toBe('artist:"Queen" track:"Say Hi"');
		expect(replacementSearches({ title: 'x' })).toEqual([]);
	});

	it('picks the playable take with the closest length', () => {
		const answer = {
			data: [
				hit(1, 'Bohemian Rhapsody (Live Aid)', 148),
				{ ...hit(2, 'Bohemian Rhapsody', 354), readable: false },
				hit(3, 'Bohemian Rhapsody', 354),
				hit(4, 'Bohemian Rhapsody', 358),
				hit(5, 'Bohemian Rhapsody', 358, { artist: { name: 'A Cover Band' } })
			]
		};
		expect(pickReplacement(old, answer)?.id).toBe(4);
	});

	it('prefers the same album over a closer length', () => {
		const answer = { data: [hit(3, 'Bohemian Rhapsody', 358, { album: { title: 'The Platinum Collection' } }), hit(4, 'Bohemian Rhapsody', 354, { album: { title: 'A Night At The Opera' } })] };
		expect(pickReplacement(old, answer)?.id).toBe(4);
	});

	it('prefers the same ISRC', () => {
		const answer = { data: [hit(3, 'Bohemian Rhapsody', 358), hit(4, 'Bohemian Rhapsody', 354, { isrc: 'GBUM71029604' })] };
		expect(pickReplacement(old, answer)?.id).toBe(4);
	});

	it('finds nothing when no take is close enough', () => {
		expect(pickReplacement(old, { data: [hit(6, 'Bohemian Rhapsody', 300)] })).toBeNull();
		expect(pickReplacement(old, { data: [] })).toBeNull();
		expect(pickReplacement(old, null)).toBeNull();
	});
});
