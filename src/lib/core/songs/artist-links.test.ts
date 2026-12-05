import { describe, expect, it } from 'vitest';
import { artistStrip, deezerArtistNamed, genreName, genreNames, mostListened, taggedArtists } from './artist-links.ts';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';

describe('links to other artists', () => {
	it('reads genre names', () => {
		expect(genreNames('pop, Disco ,  europop')).toEqual(['pop', 'disco', 'europop']);
		expect(genreName('  ')).toBeNull();
		expect(genreName('a"b')).toBeNull();
		expect(genreName(3)).toBeNull();
	});

	it('reads tagged artists once each', () => {
		const answer = { artists: [{ id: A, name: 'Ana' }, { id: A, name: 'Ana' }, { id: 'x', name: 'Odd' }, { id: B, name: 'Ben' }] };
		expect(taggedArtists(answer)).toEqual([
			{ mbid: A, name: 'Ana' },
			{ mbid: B, name: 'Ben' }
		]);
		expect(taggedArtists(null)).toEqual([]);
	});

	it('orders by listens and leaves out artists with few listeners', () => {
		const artists = [
			{ mbid: A, name: 'Ana' },
			{ mbid: B, name: 'Ben' },
			{ mbid: C, name: 'Cleo' }
		];
		const popularity = [
			{ artist_mbid: A, total_listen_count: 10, total_user_count: 5000 },
			{ artist_mbid: B, total_listen_count: 900, total_user_count: 8000 },
			{ artist_mbid: C, total_listen_count: 5000, total_user_count: 3 }
		];
		expect(mostListened(artists, popularity).map((a) => a.name)).toEqual(['Ben', 'Ana']);
		expect(mostListened(artists, popularity, 0, 1).map((a) => a.name)).toEqual(['Cleo']);
		expect(mostListened(artists, null)).toEqual([]);
	});

	it('finds the Deezer artist with the same name', () => {
		const answer = { data: [{ id: 1, name: 'ABBA Tribute' }, { id: 9, name: 'Abba' }] };
		expect(deezerArtistNamed(answer, 'ABBA')?.id).toBe('deezer-artist:9');
		expect(deezerArtistNamed(answer, 'Queen')).toBeNull();
	});

	it('keeps each artist once and leaves out the page artist', () => {
		const one = { id: 'deezer-artist:1', name: 'One', colors: ['#000', '#fff'] as const };
		const two = { id: 'deezer-artist:2', name: 'Two', colors: ['#000', '#fff'] as const };
		expect(artistStrip([one, null, two, one], 'deezer-artist:2')).toEqual([one]);
	});
});
