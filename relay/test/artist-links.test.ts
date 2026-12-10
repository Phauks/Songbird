import { describe, expect, it } from 'vitest';
import type { ArtistLinks, LyricsSource } from '../../src/lib/core/ports.ts';
import { artistLinksResponse } from '../src/artist-links.ts';
import { lyricsResponse } from '../src/song-lyrics.ts';

const url = (path: string) => new URL(`https://songbird.example${path}`);
const queen = { id: 'deezer-artist:412', name: 'Queen', colors: ['#000', '#fff'] as const };

describe('similar and genre artists', () => {
	const asked: string[] = [];
	const links = (down = false): ArtistLinks => ({
		similar: (id, name) => (asked.push(`similar ${id} ${name}`), down ? Promise.reject(new Error('offline')) : Promise.resolve([queen])),
		genre: (name) => (asked.push(`genre ${name}`), Promise.resolve([queen]))
	});

	it('answers similar artists for a Deezer artist, and 400 for anything else', async () => {
		const ok = await artistLinksResponse(url('/api/browse/similar?id=deezer-artist:9&name=ABBA'), links());
		expect(await ok.json()).toEqual({ artists: [queen] });
		expect(asked).toContain('similar deezer-artist:9 ABBA');
		expect((await artistLinksResponse(url('/api/browse/similar?id=nope&name=ABBA'), links())).status).toBe(400);
		expect((await artistLinksResponse(url('/api/browse/similar?id=deezer-artist:9&name=ABBA'), links(true))).status).toBe(502);
	});

	it('answers a genre by its tidied name', async () => {
		const ok = await artistLinksResponse(url('/api/browse/tag?name=%20Europop%20'), links());
		expect(await ok.json()).toEqual({ name: 'europop', artists: [queen] });
		expect((await artistLinksResponse(url('/api/browse/tag?name='), links())).status).toBe(400);
	});
});

describe('song page lyrics', () => {
	it('passes the song on and gives null when there are none', async () => {
		const asked: unknown[] = [];
		const source: LyricsSource = { find: (song) => (asked.push(song), Promise.resolve(song.album ? { timed: false, sync: 'plain' as const, lines: [{ text: 'La la' }] } : null)) };
		const found = await lyricsResponse(url('/api/browse/lyrics?title=Neon%20Harbor&artist=The%20Midnight%20Ferries&album=Night&duration=214'), source);
		expect(await found.json()).toEqual({ lyrics: { timed: false, sync: 'plain', lines: [{ text: 'La la' }] } });
		expect(asked[0]).toEqual({ title: 'Neon Harbor', artist: 'The Midnight Ferries', album: 'Night', duration: 214 });
		expect(await (await lyricsResponse(url('/api/browse/lyrics?title=A&artist=B'), source)).json()).toEqual({ lyrics: null });
		expect((await lyricsResponse(url('/api/browse/lyrics?title=A'), source)).status).toBe(400);
	});
});
