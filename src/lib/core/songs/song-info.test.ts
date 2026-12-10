import { describe, expect, it } from 'vitest';
import { firstReleaseYear, parseSongInfo, songInfoAddress, songInfoRequest, trackFromDeezer, shouldAskSongInfo, SONG_INFO_RETRY_MS } from './song-info.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('a song\'s album and year', () => {
	it('asks the relay for a Deezer song or one with an ISRC', () => {
		expect(songInfoAddress({ id: 'deezer:884025' })).toBe('/api/song-info?id=deezer%3A884025');
		expect(songInfoAddress({ id: 'mb:x', isrc: 'SEAYD7601020' })).toBe('/api/song-info?id=mb%3Ax&isrc=SEAYD7601020');
		expect(songInfoAddress({ id: 'youtube:abc' })).toBeNull();
	});

	it('reads the song a screen asked about', () => {
		expect(songInfoRequest(new URLSearchParams('id=deezer:884025'))).toEqual({ id: 'deezer:884025' });
		expect(songInfoRequest(new URLSearchParams('id=deezer:884025&isrc=nope'))).toBeNull();
		expect(songInfoRequest(new URLSearchParams(''))).toBeNull();
	});

	it('takes the album, ISRC and length from a Deezer track', () => {
		expect(trackFromDeezer({ isrc: 'seayd7601020', duration: 231, release_date: '2008-06-02', album: { title: ' ABBA Gold ' } })).toEqual({
			album: 'ABBA Gold',
			isrc: 'SEAYD7601020',
			seconds: 231
		});
		expect(trackFromDeezer({ album: { title: '' }, isrc: 'short', duration: 0 })).toEqual({});
		expect(trackFromDeezer({ error: { code: 800 } })).toEqual({});
		expect(trackFromDeezer(null)).toEqual({});
	});

	it('takes the earliest release of the recordings filed under the ISRC', () => {
		// As MusicBrainz answered for SEAYD7601020 on 2026-12-10: the 1976 single beside a 2023 compilation.
		const found = {
			recordings: [
				{ id: id(1), title: 'Dancing Queen', length: 231000, 'first-release-date': '2023-12-01' },
				{ id: id(2), title: 'Dancing Queen', length: 231000, 'first-release-date': '1976-08-15' }
			]
		};
		expect(firstReleaseYear(found, 231)).toBe(1976);
		expect(firstReleaseYear(found)).toBe(1976);
	});

	it('reads a date that is only a year, and skips a recording with no date', () => {
		expect(firstReleaseYear({ recordings: [{ id: id(1), length: 273626, 'first-release-date': '2015' }, { id: id(2), length: 270000 }] }, 275)).toBe(2015);
	});

	it('leaves out a recording of another length, and keeps one whose length is not known', () => {
		const found = {
			recordings: [
				{ id: id(1), length: 480000, 'first-release-date': '1970-01-01' },
				{ id: id(2), length: null, 'first-release-date': '1984' },
				{ id: id(3), length: 205000, 'first-release-date': '1990-05-01' }
			]
		};
		expect(firstReleaseYear(found, 200)).toBe(1984);
	});

	it('gives no year when nothing fits', () => {
		expect(firstReleaseYear({ recordings: [{ id: id(1), length: 480000, 'first-release-date': '1970' }] }, 200)).toBeNull();
		expect(firstReleaseYear({ recordings: [{ id: id(1), 'first-release-date': '' }] })).toBeNull();
		expect(firstReleaseYear({ recordings: [{ id: 'not-an-id', 'first-release-date': '1970' }] })).toBeNull();
		expect(firstReleaseYear({ error: 'Not Found' })).toBeNull();
		expect(firstReleaseYear(null)).toBeNull();
	});

	it('reads the relay\'s answer and drops anything odd', () => {
		expect(parseSongInfo({ album: 'ABBA Gold', year: 1976 })).toEqual({ album: 'ABBA Gold', year: 1976 });
		expect(parseSongInfo({ album: '', year: '1976' })).toEqual({});
		expect(parseSongInfo({ album: 'x'.repeat(201), year: 12 })).toEqual({});
		expect(parseSongInfo(null)).toEqual({});
	});

	it('asks once, and again later only while a part is missing', () => {
		expect(shouldAskSongInfo(undefined, 0)).toBe(true);
		expect(shouldAskSongInfo({ tries: 1, at: 0, full: true }, SONG_INFO_RETRY_MS * 5)).toBe(false);
		expect(shouldAskSongInfo({ tries: 1, at: 0, full: false }, SONG_INFO_RETRY_MS - 1)).toBe(false);
		expect(shouldAskSongInfo({ tries: 1, at: 0, full: false }, SONG_INFO_RETRY_MS)).toBe(true);
		expect(shouldAskSongInfo({ tries: 3, at: 0, full: false }, SONG_INFO_RETRY_MS * 5)).toBe(false);
	});
});
