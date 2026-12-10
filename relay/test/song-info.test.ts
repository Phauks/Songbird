import { describe, expect, it } from 'vitest';
import type { SongInfoProvider } from '../../src/lib/core/ports.ts';
import { OpenSongInfo, songInfoResponse } from '../src/song-info.ts';

const RECORDING = '00000000-0000-4000-8000-000000000001';
const ask = (query: string, from: SongInfoProvider) => songInfoResponse(new URL(`https://songbird.example/api/song-info?${query}`), from);

describe('a song\'s album and year', () => {
	it('takes the album from Deezer and the first release year from MusicBrainz by the track\'s ISRC', async () => {
		const asked: string[] = [];
		const provider = new OpenSongInfo(
			async (path) => (asked.push(path), { isrc: 'SEAYD7601020', duration: 231, release_date: '2008-06-02', album: { title: 'ABBA Gold' } }),
			{ json: async (url) => (asked.push(url), { recordings: [{ id: RECORDING, length: 231000, 'first-release-date': '1976-08-15' }] }) }
		);
		expect(await provider.info({ id: 'deezer:884025' })).toEqual({ album: 'ABBA Gold', year: 1976 });
		expect(asked).toEqual(['/track/884025', 'https://musicbrainz.org/ws/2/isrc/SEAYD7601020?fmt=json']);
	});

	it('gives the album alone when MusicBrainz does not answer or the track has no ISRC', async () => {
		const quiet = new OpenSongInfo(async () => ({ isrc: 'SEAYD7601020', album: { title: 'ABBA Gold' } }), { json: async () => null });
		expect(await quiet.info({ id: 'deezer:884025' })).toEqual({ album: 'ABBA Gold' });
		let asked = 0;
		const bare = new OpenSongInfo(async () => ({ album: { title: 'ABBA Gold' } }), { json: async () => (asked++, null) });
		expect(await bare.info({ id: 'deezer:884025' })).toEqual({ album: 'ABBA Gold' });
		expect(asked).toBe(0);
	});

	it('asks nothing for a song no catalogue track can be found for', async () => {
		const provider = new OpenSongInfo(
			async () => Promise.reject(new Error('not asked')),
			{ json: async () => Promise.reject(new Error('not asked')) }
		);
		expect(await provider.info({ id: 'youtube:abc' })).toEqual({});
	});

	it('answers with what is known, kept a week when whole and an hour when a part is missing', async () => {
		const whole = await ask('id=deezer%3A884025', { info: async () => ({ album: 'ABBA Gold', year: 1976 }) });
		expect(await whole.json()).toEqual({ album: 'ABBA Gold', year: 1976 });
		expect(whole.headers.get('cache-control')).toBe('public, max-age=604800');
		const part = await ask('id=deezer%3A884025', { info: async () => ({ album: 'ABBA Gold' }) });
		expect(await part.json()).toEqual({ album: 'ABBA Gold' });
		expect(part.headers.get('cache-control')).toBe('public, max-age=600');
	});

	it('answers 404 for a song it cannot look up and 502 when a service is down', async () => {
		let asked = 0;
		const never: SongInfoProvider = { info: async () => (asked++, {}) };
		expect((await ask('id=youtube%3Aabc', never)).status).toBe(404);
		expect((await ask('', never)).status).toBe(404);
		expect(asked).toBe(0);
		const down = await ask('id=deezer%3A1', { info: () => Promise.reject(new Error('offline')) });
		expect(down.status).toBe(502);
		expect(down.headers.get('cache-control')).toBe('no-store');
	});
});
