import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SongLists } from '../../src/lib/core/ports.ts';
import { DeezerLists, discoverResponse, isDiscoverPath } from '../src/discover.ts';

const song = { id: 'deezer:1', title: 'One', artist: 'A', duration: 200, colors: ['#000', '#fff'] as const };
const tile = { kind: 'playlist' as const, id: '8847611602', title: 'Duets Essentials', colors: ['#000', '#fff'] as const };
const lists = (down = false): SongLists => {
	const answer = <T>(value: T) => (down ? Promise.reject(new Error('offline')) : Promise.resolve(value));
	return {
		playlists: () => answer([tile]),
		genres: () => answer([{ ...tile, kind: 'genre' as const, id: '132', title: 'Pop' }]),
		playlist: (id) => answer(id === tile.id ? { ...tile, songs: [song], duration: 200 } : null),
		genre: (id) => answer(id === '132' ? { ...tile, kind: 'genre' as const, id, title: 'Pop', songs: [song], duration: 200 } : null)
	};
};
const url = (path: string) => new URL(`https://songbird.example${path}`);

afterEach(() => vi.unstubAllGlobals());

describe('discover answers', () => {
	it('answers only its own paths', () => {
		expect(isDiscoverPath('/api/browse/playlists')).toBe(true);
		expect(isDiscoverPath('/api/browse/genre')).toBe(true);
		expect(isDiscoverPath('/api/browse/artist')).toBe(false);
	});

	it('gives tiles, lists, 404 for unknown lists and 502 when Deezer is down', async () => {
		expect(await (await discoverResponse(url('/api/browse/playlists'), lists())).json()).toMatchObject([{ title: 'Duets Essentials' }]);
		expect(await (await discoverResponse(url('/api/browse/genres'), lists())).json()).toMatchObject([{ title: 'Pop' }]);
		expect(await (await discoverResponse(url('/api/browse/playlist?id=8847611602'), lists())).json()).toMatchObject({ songs: [{ title: 'One' }] });
		expect(await (await discoverResponse(url('/api/browse/genre?id=132'), lists())).json()).toMatchObject({ title: 'Pop' });
		expect((await discoverResponse(url('/api/browse/playlist?id=1'), lists())).status).toBe(404);
		expect((await discoverResponse(url('/api/browse/playlists'), lists(true))).status).toBe(502);
	});

	it('fetches only Deezer playlist and genre numbers', async () => {
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		expect(await new DeezerLists().playlist('../user/1')).toBeNull();
		expect(await new DeezerLists().playlist('')).toBeNull();
		expect(await new DeezerLists().genre('0')).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
	});

	it('leaves out a playlist Deezer fails to give and keeps the rest', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (address: string) =>
				address.includes('7280809544')
					? new Response('down', { status: 500 })
					: Response.json({ id: Number(address.split('/').pop()), title: 'List', nb_tracks: 10, tracks: { data: [] } })
			)
		);
		const tiles = await new DeezerLists().playlists();
		expect(tiles.length).toBeGreaterThan(5);
		expect(tiles.some((found) => found.id === '7280809544')).toBe(false);
	});
});
