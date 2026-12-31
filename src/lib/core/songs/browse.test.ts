import { describe, expect, it } from 'vitest';
import { albumFromDeezer, albumPage, artistFromDeezer, artistPage, browseResults, deezerAlbumNumber, deezerAlbumOfTrack, deezerArtistNumber, deezerPageUrl, deezerSongNumber, songPage, FIRST_SONGS, songsFirst } from './browse.ts';

// Trimmed from Deezer's answers for ABBA on 2026-12-04.
const abba = { id: 180, name: 'ABBA', picture_medium: 'https://cdn-images.dzcdn.net/images/artist/1cd9/250x250.jpg', nb_album: 37 };
const gold = { id: 100323, title: 'ABBA Gold', cover_medium: 'https://cdn-images.dzcdn.net/images/cover/b8b7/250x250.jpg', release_date: '2008-06-02', artist: { id: 180, name: 'ABBA' } };
const track = (id: number, title: string, duration = 231) => ({ id, title, duration, artist: { id: 180, name: 'ABBA' }, album: { id: 100323, title: 'ABBA Gold', cover_medium: gold.cover_medium } });

describe('browsing by artist and album', () => {
	it('reads ids for each kind', () => {
		expect(deezerArtistNumber('deezer-artist:180')).toBe('180');
		expect(deezerAlbumNumber('deezer-album:100323')).toBe('100323');
		expect(deezerSongNumber('deezer:884025')).toBe('884025');
		expect(deezerArtistNumber('deezer:180')).toBeNull();
		expect(deezerPageUrl('deezer-artist:180')).toBe('https://www.deezer.com/artist/180');
		expect(deezerPageUrl('deezer-album:302127')).toBe('https://www.deezer.com/album/302127');
		expect(deezerPageUrl('deezer:884025')).toBe('https://www.deezer.com/track/884025');
		expect(deezerPageUrl('youtube:dQw4w9WgXcQ')).toBeNull();
		expect(deezerAlbumNumber('deezer-album:../x')).toBeNull();
	});

	it('reads artists and albums, keeping only https pictures', () => {
		expect(artistFromDeezer(abba)).toMatchObject({ id: 'deezer-artist:180', name: 'ABBA', picture: abba.picture_medium });
		expect(artistFromDeezer({ ...abba, picture_medium: 'http://x/y.jpg' })?.picture).toBeUndefined();
		expect(artistFromDeezer({ id: 1 })).toBeNull();
		expect(albumFromDeezer(gold)).toMatchObject({ id: 'deezer-album:100323', title: 'ABBA Gold', artist: 'ABBA', year: 2008 });
		expect(albumFromDeezer({ id: 2, title: 'Voyage' }, 'ABBA')).toMatchObject({ artist: 'ABBA' });
		expect(albumFromDeezer({ id: 2, title: 'Voyage', release_date: '0000-00-00' })?.year).toBeUndefined();
	});

	it('gives artists and albums for a search', () => {
		const results = browseResults({ data: [abba, { name: 'no id' }] }, { data: [gold] });
		expect(results.artists.map((a) => a.name)).toEqual(['ABBA']);
		expect(results.albums.map((a) => a.title)).toEqual(['ABBA Gold']);
		expect(browseResults(null, { error: { message: 'quota' } })).toEqual({ artists: [], albums: [], playlists: [] });
	});

	it('puts albums named like the search first', () => {
		const abbey = { id: 3, title: 'Abbey Road', artist: { name: 'The Beatles' } };
		const results = browseResults(null, { data: [abbey, gold] }, 'abba');
		expect(results.albums.map((a) => a.title)).toEqual(['ABBA Gold', 'Abbey Road']);
	});

	it("builds an artist's page", () => {
		const page = artistPage(abba, { data: [track(1, 'Dancing Queen'), track(2, 'DANCING QUEEN')] }, { data: [{ id: 2, title: 'Voyage', release_date: '2021-11-05' }] })!;
		expect(page.top.map((s) => s.title)).toEqual(['Dancing Queen']);
		expect(page.albums[0]).toMatchObject({ title: 'Voyage', artist: 'ABBA', year: 2021 });
		expect(page.albumCount).toBe(37);
		expect(artistPage({ error: {} }, null, null)).toBeNull();
	});

	it("builds an album's page and puts the album back on each song", () => {
		const page = albumPage({ ...gold, duration: 4567, tracks: { data: [{ id: 1, title: 'Dancing Queen', duration: 231, artist: { name: 'ABBA' } }] } })!;
		expect(page.songs[0]).toMatchObject({ id: 'deezer:1', album: 'ABBA Gold', art: gold.cover_medium });
		expect(page.duration).toBe(4567);
		expect(albumPage({ ...gold, tracks: { data: [track(1, 'A', 100), track(2, 'B', 50)] } })!.duration).toBe(150);
	});

	it("builds a song's page with its artist, album and other songs", () => {
		const page = songPage(track(884025, 'Dancing Queen'), { data: [track(884025, 'Dancing Queen'), track(2, 'Mamma Mia')] })!;
		expect(page.song.id).toBe('deezer:884025');
		expect(page.artist?.id).toBe('deezer-artist:180');
		expect(page.album).toMatchObject({ id: 'deezer-album:100323', title: 'ABBA Gold' });
		expect(page.more.map((s) => s.title)).toEqual(['Mamma Mia']);
		expect(songPage({}, null)).toBeNull();
	});

	it("lists the album's other songs with their track numbers", () => {
		const album = { ...gold, tracks: { data: [track(1, 'Dancing Queen'), track(884025, 'Knowing Me, Knowing You'), track(3, 'Take a Chance on Me')] } };
		const page = songPage(track(884025, 'Knowing Me, Knowing You'), null, album)!;
		expect(page.albumSongs?.map(({ number, song }) => `${number} ${song.title}`)).toEqual(['1 Dancing Queen', '3 Take a Chance on Me']);
		expect(songPage(track(884025, 'X'), null, { ...album, id: 9 })!.albumSongs).toBeUndefined();
		expect(deezerAlbumOfTrack(track(1, 'A'))).toBe('100323');
		expect(deezerAlbumOfTrack({})).toBeNull();
	});
});

describe('the order of a search for everything', () => {
	const songs = Array.from({ length: 25 }, (_, i) => i);

	it('puts the first songs above the artists, albums and playlists, and the rest under them', () => {
		const { first, rest } = songsFirst(songs, true);
		expect(first).toEqual(songs.slice(0, FIRST_SONGS));
		expect([...first, ...rest]).toEqual(songs);
		expect(songsFirst([1, 2], true)).toEqual({ first: [1, 2], rest: [] });
	});

	it('keeps the songs in one list when there is nothing to put between them', () => {
		expect(songsFirst(songs, false)).toEqual({ first: songs, rest: [] });
	});
});
