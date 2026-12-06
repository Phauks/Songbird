import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CatalogProvider, LinkedVideos } from '../../src/lib/core/ports.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { linkedRecording, linkSearch, YouTubeLinkedVideos } from '../src/youtube-link.ts';

const song: Song = { id: 'deezer:781592622', title: 'Never Gonna Give You Up', artist: 'Rick Astley', duration: 213, isrc: 'GBARL9300135', colors: ['#000000', '#ffffff'] };
const catalog: Pick<CatalogProvider, 'search' | 'get'> = { search: async () => [song], get: async () => undefined };
const videos = (details: LinkedVideos['details']): LinkedVideos => ({ details, recordings: async () => [] });
const body = async (response: Response) => (await response.json()) as { songs: Song[]; link?: string; code?: string };

afterEach(() => vi.unstubAllGlobals());

describe('a YouTube link in the song search', () => {
	it('answers the one song, with the video in its id', async () => {
		const found = videos(async () => ({ title: 'Rick Astley - Never Gonna Give You Up (Official Video)', channel: 'Rick Astley' }));
		const response = await linkSearch({ kind: 'video', video: 'dQw4w9WgXcQ' }, found, catalog);
		expect(response.status).toBe(200);
		expect(await body(response)).toEqual({ link: 'video', songs: [{ ...song, id: 'youtube:dQw4w9WgXcQ' }] });
	});

	it('says when the link is not to one video, or the video is gone', async () => {
		expect(await body(await linkSearch({ kind: 'other' }, videos(async () => null), catalog))).toEqual({ link: 'not-video', songs: [] });
		expect(await body(await linkSearch({ kind: 'video', video: 'aaaaaaaaaaa' }, videos(async () => null), catalog))).toEqual({ link: 'missing', songs: [] });
	});

	it('answers 502 when YouTube could not be asked, and keeps no answer', async () => {
		const down = await linkSearch({ kind: 'video', video: 'bbbbbbbbbbb' }, videos(() => Promise.reject(new Error('offline'))), catalog);
		expect(down.status).toBe(502);
		expect((await body(down)).code).toBe('search-down');
		const up = videos(async () => ({ title: 'Rick Astley - Never Gonna Give You Up', channel: 'Rick Astley' }));
		expect((await body(await linkSearch({ kind: 'video', video: 'bbbbbbbbbbb' }, up, catalog))).link).toBe('video');
	});
});

describe('YouTube oEmbed', () => {
	it('reads the title and channel, and null for a missing or private video', async () => {
		const fetch = vi.fn(async (address: string) =>
			address.includes('dQw4w9WgXcQ')
				? Response.json({ title: 'Rick Astley - Never Gonna Give You Up (Official Video)', author_name: 'Rick Astley' })
				: new Response('Unauthorized', { status: 401 })
		);
		vi.stubGlobal('fetch', fetch);
		const linked = new YouTubeLinkedVideos({ recordingsForVideo: async () => [] });
		expect(await linked.details('dQw4w9WgXcQ')).toEqual({ title: 'Rick Astley - Never Gonna Give You Up (Official Video)', channel: 'Rick Astley' });
		expect(String(fetch.mock.calls[0][0])).toBe('https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ');
		expect(await linked.details('ccccccccccc')).toBeNull();
	});

	it('throws when YouTube is down', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })));
		await expect(new YouTubeLinkedVideos({ recordingsForVideo: async () => [] }).details('dQw4w9WgXcQ')).rejects.toThrow('503');
	});
});

describe('song prep for a song from a link', () => {
	it('uses the linked video, as a music video when its title says so', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({ title: 'Rick Astley - Never Gonna Give You Up (Official Video)', author_name: 'Rick Astley' })));
		expect(await linkedRecording({ ...song, id: 'youtube:dQw4w9WgXcQ' })).toEqual({
			ref: 'dQw4w9WgXcQ',
			title: 'Rick Astley - Never Gonna Give You Up (Official Video)',
			channel: 'Rick Astley',
			duration: null,
			kind: 'music-video'
		});
	});

	it('still uses the video when YouTube does not answer', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
		expect(await linkedRecording({ ...song, id: 'youtube:dQw4w9WgXcQ' })).toMatchObject({ ref: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up' });
	});

	it('leaves other songs to the search', async () => {
		expect(await linkedRecording(song)).toBeNull();
	});
});
