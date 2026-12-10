/** Lyrics details for any song (src/room-songs.ts), and the LRCLIB entry song prep would time (src/song-lyrics.ts). */
import { describe, expect, it } from 'vitest';
import type { FoundLyrics } from '../../src/lib/core/lyrics/found.ts';
import type { LyricsDetailsAnswer } from '../../src/lib/core/lyrics/details.ts';
import { emptyRoom, type RoomState } from '../../src/lib/core/room/queue.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { RoomSongs, songFromQuery } from '../src/room-songs.ts';
import { RoomSongData } from '../src/song-data.ts';
import { lrclibFound } from '../src/song-lyrics.ts';
import type { PoliteFetch } from '../src/suggest-sources.ts';

const SONG: Song = { id: 'deezer:1', title: 'A song', artist: 'Someone', duration: 60, colors: ['#000000', '#ffffff'] };
const FOLDER = 'stems/abc/htdemucs/';
const LOOKED_UP: FoundLyrics = { found: true, instrumental: false, lrclibId: 9, lineTimes: false, wordTimes: false, lines: 3, words: 9, expected: 'fair' };

function songs(files: Record<string, string>, inRoom: boolean) {
	const asked: string[] = [];
	const room = { ...emptyRoom('ABCD'), queue: inRoom ? [{ id: 'q1', song: SONG, singer: 'Ana', round: 0 }] : [] } as unknown as RoomState;
	const data = new RoomSongData({ folder: () => (inRoom ? FOLDER : null), has: (path) => path in files, text: (path) => files[path] ?? null, revision: () => 0 });
	const routes = new RoomSongs({
		data,
		lyrics: { entry: (song) => (asked.push(song.title), Promise.resolve(LOOKED_UP)) },
		host: () => Promise.reject(new Error('unused')),
		onPartsChanged: () => Promise.resolve()
	});
	const ask = async (query = '', host = true) => {
		const response = await routes.handle(new Request(`https://x/api/songs/deezer%3A1/lyrics-details${query}`), room, SONG.id, 'lyrics-details', () => Promise.resolve(host));
		return { status: response.status, body: response.status === 200 ? ((await response.json()) as LyricsDetailsAnswer) : null };
	};
	return { ask, asked };
}

describe('lyrics details', () => {
	it('looks a song up on LRCLIB before its words are timed', async () => {
		const { ask, asked } = songs({}, true);
		expect(await ask()).toEqual({ status: 200, body: { found: LOOKED_UP, timed: null } });
		expect(asked).toEqual(['A song']);
	});

	it('uses the kept lookup and the timing once the words are timed', async () => {
		const line = { text: 'a b', words: [{ text: 'a', start: 1, end: 2 }, { text: 'b', start: 2, end: 3 }] };
		const { ask, asked } = songs(
			{
				[`${FOLDER}lyrics.json`]: JSON.stringify({ lines: [line], report: { placement: 'line-times' } }),
				[`${FOLDER}lyrics.found.json`]: JSON.stringify({ found: true, lrclibId: 42, lrclibDuration: 60, synced: true, lines: [{ text: 'a b', start: 1 }] })
			},
			true
		);
		const { body } = await ask();
		expect(body?.found).toMatchObject({ lrclibId: 42, lineTimes: true, lines: 1, words: 2, expected: 'good' });
		expect(body?.timed).toMatchObject({ wordsFrom: 'lrclib', lrclibId: 42, words: 2 });
		expect(asked).toEqual([]);
	});

	it('answers for a song not in the room when it names itself, and only to the host', async () => {
		const { ask } = songs({}, false);
		expect((await ask('?title=Other&artist=Band&duration=200')).body).toEqual({ found: LOOKED_UP, timed: null });
		expect((await ask()).status).toBe(400);
		expect((await ask('?title=Other&artist=Band', false)).status).toBe(403);
		expect(songFromQuery('x', new URL('https://x/?title=T&artist=A&album=B&duration=9999'))).toMatchObject({ title: 'T', artist: 'A', album: 'B', duration: 3600 });
	});
});

describe('lrclibFound', () => {
	const web = (answers: Record<string, unknown>) => {
		const asked: string[] = [];
		const fake = { json: (url: string) => (asked.push(url), Promise.resolve(Object.entries(answers).find(([key]) => url.includes(key))?.[1] ?? null)) } as unknown as PoliteFetch;
		return { fake, asked };
	};
	const entry = { id: 5, duration: 60, instrumental: false, plainLyrics: 'a b', syncedLyrics: '[00:01.00] a b', hasWordSync: false };

	it('takes a same-length copy with word starts over the exact match, as song prep does', async () => {
		const { fake } = web({ '/get?': entry, '/search?': [{ ...entry, id: 6, duration: 61, hasWordSync: true }] });
		expect(await lrclibFound(SONG, fake)).toMatchObject({ lrclibId: 6, wordTimes: true, expected: 'good' });
	});

	it('needs no search for an exact match with word starts, and is null when LRCLIB does not answer', async () => {
		const { fake, asked } = web({ '/get?': { ...entry, hasWordSync: true } });
		expect(await lrclibFound(SONG, fake)).toMatchObject({ lrclibId: 5, wordTimes: true });
		expect(asked).toHaveLength(1);
		expect(await lrclibFound(SONG, web({}).fake)).toBeNull();
		expect(await lrclibFound(SONG, web({ '/search?': [] }).fake)).toMatchObject({ found: false, expected: 'none' });
	});
});
