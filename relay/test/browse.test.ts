import { describe, expect, it } from 'vitest';
import type { CatalogBrowser } from '../../src/lib/core/ports.ts';
import { browseResponse } from '../src/browse.ts';

const artist = { id: 'deezer-artist:180', name: 'ABBA', colors: ['#000', '#fff'] as const };

function source(down = false): CatalogBrowser & { asked: string[] } {
	const asked: string[] = [];
	const answer = <T>(what: string, value: T) => (asked.push(what), down ? Promise.reject(new Error('offline')) : Promise.resolve(value));
	return {
		asked,
		find: (q) => answer(`find ${q}`, { artists: [artist], albums: [], playlists: [] }),
		artist: (id) => answer(`artist ${id}`, id === artist.id ? { artist, top: [], albums: [] } : null),
		album: (id) => answer(`album ${id}`, null),
		song: (id) => answer(`song ${id}`, null)
	};
}

const ask = (path: string, from: CatalogBrowser) => browseResponse(new URL(`https://songbird.example${path}`), from);

describe('browse answers', () => {
	it('gives artists and albums for a search', async () => {
		const from = source();
		const response = await ask('/api/browse?q=abba', from);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ artists: [{ name: 'ABBA' }] });
		expect(from.asked).toEqual(['find abba']);
	});

	it('gives a page, or 404 for an id the catalogue does not know', async () => {
		const from = source();
		expect((await ask('/api/browse/artist?id=deezer-artist%3A180', from)).status).toBe(200);
		expect((await ask('/api/browse/album?id=deezer-album%3A1', from)).status).toBe(404);
		// Only Deezer numbers are looked up.
		expect((await ask('/api/browse/playlist?id=x', from)).status).toBe(404);
	});

	it('answers 502 when the catalogue is down', async () => {
		expect((await ask('/api/browse/song?id=deezer%3A1', source(true))).status).toBe(502);
	});
});

describe('about answers', () => {
	const more = {
		artist: async (id: string, name: string) => (id === 'deezer-artist:180' ? { facts: [{ kind: 'formed' as const, value: '1972' }], summary: `${name} were a pop group.` } : null),
		album: async () => null
	};

	it('gives more about an artist, and 404 when nothing is found', async () => {
		const found = await browseResponse(new URL('https://songbird.example/api/browse/about?id=deezer-artist%3A180&name=ABBA'), source(), more);
		expect(found.status).toBe(200);
		expect(await found.json()).toMatchObject({ summary: 'ABBA were a pop group.' });
		expect((await browseResponse(new URL('https://songbird.example/api/browse/about?id=deezer-album%3A1'), source(), more)).status).toBe(404);
		expect((await browseResponse(new URL('https://songbird.example/api/browse/about?id=deezer%3A1'), source(), more)).status).toBe(404);
	});
});
