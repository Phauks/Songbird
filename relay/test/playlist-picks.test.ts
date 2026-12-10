import { describe, expect, it } from 'vitest';
import type { ArtistLinks } from '../../src/lib/core/ports.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { DeezerSongsLike, playlistPicksResponse } from '../src/playlist-picks.ts';

const song = (id: string, artist: string): Song => ({ id: `deezer:${id}`, title: `Song ${id}`, artist, duration: 200, colors: ['#000000', '#ffffff'] });

function setUp() {
	const asked: string[] = [];
	const links: ArtistLinks = {
		async similar(id, _name, limit) {
			asked.push(`similar ${id} ${limit}`);
			if (id === 'deezer-artist:1') return [{ id: 'deezer-artist:11', name: 'Like One', colors: ['#000000', '#ffffff'] }];
			throw new Error('ListenBrainz did not answer');
		},
		async genre() {
			return [];
		}
	};
	const find = async (name: string) => (name === 'Nobody' ? null : { id: `deezer-artist:${name === 'One' ? 1 : 2}`, name });
	const top = async (artistId: string, limit: number) => {
		asked.push(`top ${artistId} ${limit}`);
		return [song(`${artistId}-a`, artistId), song(`${artistId}-b`, artistId)];
	};
	return { asked, source: new DeezerSongsLike(links, find, top) };
}

describe('songs suggested for a playlist', () => {
	it("mixes each artist's own top songs with songs by similar artists, one artist after another", async () => {
		const { asked, source } = setUp();
		const groups = await source.like(['One', 'Nobody', 'Two']);
		expect(groups.map((group) => group.map((item) => item.id))).toEqual([
			['deezer:deezer-artist:11-a', 'deezer:deezer-artist:1-a', 'deezer:deezer-artist:11-b', 'deezer:deezer-artist:1-b'],
			[],
			// Similar artists failed for this one: its own songs still show.
			['deezer:deezer-artist:2-a', 'deezer:deezer-artist:2-b']
		]);
		expect(asked.filter((line) => line.startsWith('similar'))).toEqual(['similar deezer-artist:1 3', 'similar deezer-artist:2 3']);
	});

	it('answers one list an artist, refuses no artists, and does not keep an empty answer', async () => {
		const { source } = setUp();
		const found = await playlistPicksResponse(new URL('https://relay.test/api/browse/like?artist=One&artist=one&artist=Two'), source);
		expect(found.headers.get('cache-control')).toBe('max-age=86400');
		expect(((await found.json()) as { groups: Song[][] }).groups).toHaveLength(2);
		expect((await playlistPicksResponse(new URL('https://relay.test/api/browse/like'), source)).status).toBe(400);
		const none = await playlistPicksResponse(new URL('https://relay.test/api/browse/like?artist=Nobody'), source);
		expect(none.headers.get('cache-control')).toBe('no-store');
	});
});
