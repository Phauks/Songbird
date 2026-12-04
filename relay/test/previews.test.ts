import { describe, expect, it } from 'vitest';
import type { SongPreviews } from '../../src/lib/core/ports.ts';
import { previewResponse } from '../src/previews.ts';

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
