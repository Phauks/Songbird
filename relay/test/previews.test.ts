import { describe, expect, it } from 'vitest';
import type { SongPreviews } from '../../src/lib/core/ports.ts';
import { artResponse, previewResponse } from '../src/previews.ts';

const LINK = 'https://cdnt-preview.dzcdn.net/api/1/1/a.mp3?hdnea=exp=1';

function source(answer: () => Promise<string | null>): SongPreviews & { asked: unknown[] } {
	const asked: unknown[] = [];
	return { asked, find: (song) => (asked.push(song), answer()) };
}

const ask = (query: string, from: SongPreviews) => previewResponse(new URL(`https://songbird.example/api/preview?${query}`), from);

describe('song previews', () => {
	it('sends the screen to a fresh preview link', async () => {
		const from = source(async () => LINK);
		const response = await ask('id=deezer%3A884025', from);
		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe(LINK);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(from.asked).toEqual([{ id: 'deezer:884025' }]);
	});

	it('looks a song from another catalogue up by ISRC', async () => {
		const from = source(async () => LINK);
		expect((await ask('id=musicbrainz%3Ax&isrc=SEAYD7601020', from)).status).toBe(302);
		expect(from.asked).toEqual([{ id: 'musicbrainz:x', isrc: 'SEAYD7601020' }]);
	});

	it('answers 404 for a song with no preview, without asking Deezer when it cannot have one', async () => {
		const from = source(async () => null);
		expect((await ask('id=musicbrainz%3Ax', from)).status).toBe(404);
		expect(from.asked).toEqual([]);
		expect((await ask('id=deezer%3A1', from)).status).toBe(404);
	});

	it('answers 502 when Deezer is down', async () => {
		expect((await ask('id=deezer%3A1', source(() => Promise.reject(new Error('offline'))))).status).toBe(502);
	});
});

describe('album art look-up', () => {
	const COVER = 'https://cdn-images.dzcdn.net/images/cover/b8b7/250x250-000000-80-0-0.jpg';
	const found = async () => ({ id: 1, readable: true, album: { cover_medium: COVER } });
	const art = (query: string, track: (path: string) => Promise<unknown> = found) =>
		artResponse(new URL(`https://songbird.example/api/art?${query}`), track);

	it('sends the screen to the cover and lets the browser keep the answer', async () => {
		const response = await art('id=deezer%3A884025');
		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe(COVER);
		expect(response.headers.get('cache-control')).toBe('public, max-age=604800');
	});

	it('answers with the address itself when a cover has to tell pictures apart', async () => {
		const response = await art('id=deezer%3A884025&as=address');
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('public, max-age=604800');
		expect(await response.json()).toEqual({ art: COVER });
	});

	it('answers 404 for a song with no art and 502 when Deezer is down', async () => {
		expect((await art('id=deezer%3A1&as=address', async () => ({ error: { code: 800 } }))).status).toBe(404);
		expect((await art('id=musicbrainz%3Ax&as=address')).status).toBe(404);
		expect((await art('id=deezer%3A1&as=address', () => Promise.reject(new Error('offline')))).status).toBe(502);
	});
});
