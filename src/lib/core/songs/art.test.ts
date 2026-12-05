import { describe, expect, it } from 'vitest';
import { artAddress, artFor, artFromDeezer } from './art.ts';

describe('album art look-up', () => {
	it('asks the relay for a Deezer song or one with an ISRC', () => {
		expect(artAddress({ id: 'deezer:42' })).toBe('/api/art?id=deezer%3A42');
		expect(artAddress({ id: 'mb:x', isrc: 'GBAYE0601498' })).toBe('/api/art?id=mb%3Ax&isrc=GBAYE0601498');
		expect(artAddress({ id: 'demo-01' })).toBeNull();
	});

	it('keeps a song its own art', () => {
		expect(artFor({ id: 'deezer:42', art: 'https://cdn-images.dzcdn.net/a.jpg' })).toBe('https://cdn-images.dzcdn.net/a.jpg');
		expect(artFor({ id: 'deezer:42' })).toBe('/api/art?id=deezer%3A42');
	});

	it('takes only a cover on Deezer image servers', () => {
		const cover = 'https://cdn-images.dzcdn.net/images/cover/b8b7/250x250.jpg';
		expect(artFromDeezer({ album: { cover_medium: cover } })).toBe(cover);
		expect(artFromDeezer({ album: { cover_medium: 'https://evil.example/x.jpg' } })).toBeNull();
		expect(artFromDeezer({ album: { cover_medium: 'http://cdn-images.dzcdn.net/x.jpg' } })).toBeNull();
		expect(artFromDeezer({ error: { code: 800 } })).toBeNull();
		expect(artFromDeezer(null)).toBeNull();
	});
});
