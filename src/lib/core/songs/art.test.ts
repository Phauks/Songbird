import { describe, expect, it } from 'vitest';
import { parseSong } from '../room/protocol.ts';
import { artAddress, artFor, artFromDeezer, artFromLookup, artLookup, isSongArtAddress, wantsArtAddress } from './art.ts';

describe('album art look-up', () => {
	it('asks the relay for a Deezer song or one with an ISRC', () => {
		expect(artAddress({ id: 'deezer:42' })).toBe('/api/art?id=deezer%3A42');
		expect(artAddress({ id: 'mb:x', isrc: 'GBAYE0601498' })).toBe('/api/art?id=mb%3Ax&isrc=GBAYE0601498');
		expect(artAddress({ id: 'demo-01' })).toBeNull();
	});

	it('asks for the address itself and reads the answer', () => {
		expect(artLookup({ id: 'deezer:42' })).toBe('/api/art?id=deezer%3A42&as=address');
		expect(artLookup({ id: 'demo-01' })).toBeNull();
		expect(wantsArtAddress(new URL('https://songbird.example' + artLookup({ id: 'deezer:42' })).searchParams)).toBe(true);
		expect(wantsArtAddress(new URL('https://songbird.example' + artAddress({ id: 'deezer:42' })).searchParams)).toBe(false);
		const cover = 'https://cdn-images.dzcdn.net/images/cover/b8b7/250x250.jpg';
		expect(artFromLookup({ art: cover })).toBe(cover);
		expect(artFromLookup({ art: 'https://evil.example/x.jpg' })).toBeNull();
		expect(artFromLookup({})).toBeNull();
		expect(artFromLookup(null)).toBeNull();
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

describe('the art a song may carry', () => {
	it('takes the catalogues\' image servers', () => {
		expect(isSongArtAddress('https://cdn-images.dzcdn.net/images/cover/b8b7/250x250.jpg')).toBe(true);
		expect(isSongArtAddress('https://api.deezer.com/album/302127/image')).toBe(true);
		expect(isSongArtAddress('https://coverartarchive.org/release-group/1b022e01-4da6-387b-8658-8678046e4cef/front-250')).toBe(true);
		expect(isSongArtAddress('https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg')).toBe(true);
	});

	it('refuses any other server, plain http and look-alike names', () => {
		expect(isSongArtAddress('https://evil.example/picture.jpg')).toBe(false);
		expect(isSongArtAddress('http://cdn-images.dzcdn.net/x.jpg')).toBe(false);
		expect(isSongArtAddress('https://dzcdn.net.evil.example/x.jpg')).toBe(false);
		expect(isSongArtAddress('https://evildzcdn.net/x.jpg')).toBe(false);
		expect(isSongArtAddress('https://i.ytimg.com@evil.example/x.jpg')).toBe(false);
		expect(isSongArtAddress('https://i.ytimg.com:8443/x.jpg')).toBe(false);
		expect(isSongArtAddress(`https://i.ytimg.com/${'a'.repeat(500)}`)).toBe(false);
		expect(isSongArtAddress(undefined)).toBe(false);
	});

	it('drops other art from a song a screen sends, and keeps the song', () => {
		const song = { id: 'deezer:42', title: 'Song', artist: 'Singer', duration: 200, colors: ['#ff4f9a', '#5b2bff'] };
		expect(parseSong({ ...song, art: 'https://evil.example/picture.jpg' })).toEqual(song);
		const art = 'https://cdn-images.dzcdn.net/images/cover/b8b7/250x250.jpg';
		expect(parseSong({ ...song, art })).toEqual({ ...song, art });
	});
});
