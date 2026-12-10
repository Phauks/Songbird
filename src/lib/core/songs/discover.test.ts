import { describe, expect, it } from 'vitest';
import { LIST_DESCRIPTION_MAX, SINGING_PLAYLISTS, byDeezerEditors, deezerPlaylistUrl, playlistsFromSearch, genreListFromDeezer, genresFromDeezer, isListId, playlistFromDeezer, playlistTileFromDeezer, randomSong } from './discover.ts';
import type { Song } from './songs.ts';

const track = (id: number, title: string, artist: string) => ({ id, title, duration: 200, artist: { name: artist }, album: { title: 'X' } });
const playlist = {
	id: 8847611602,
	title: 'Duets Essentials',
	nb_tracks: 70,
	creator: { name: 'Laeti - Deezer Pop Editor' },
	picture_medium: 'https://cdn-images.dzcdn.net/images/playlist/x/250x250.jpg',
	tracks: { data: [track(1, 'One', 'A'), { id: 2 }, track(3, 'Two', 'B'), track(4, 'One', 'A')] }
};

describe('discover', () => {
	it('offers only its own hand-picked playlists, each once', () => {
		expect(new Set(SINGING_PLAYLISTS).size).toBe(SINGING_PLAYLISTS.length);
		expect(SINGING_PLAYLISTS.every(isListId)).toBe(true);
		expect(isListId('12a')).toBe(false);
		expect(isListId(5)).toBe(false);
	});

	it('reads a playlist tile with its picture and song count', () => {
		expect(playlistTileFromDeezer(playlist)).toEqual({
			kind: 'playlist',
			id: '8847611602',
			title: 'Duets Essentials',
			picture: 'https://cdn-images.dzcdn.net/images/playlist/x/250x250.jpg',
			count: 70,
			by: 'Laeti - Deezer Pop Editor',
			colors: expect.any(Array)
		});
		expect(byDeezerEditors({ by: 'Laeti - Deezer Pop Editor' })).toBe(true);
		expect(byDeezerEditors({ by: 'Lentil' })).toBe(false);
		expect(byDeezerEditors({})).toBe(false);
		expect(playlistTileFromDeezer({ id: 1 })).toBeNull();
		expect(playlistTileFromDeezer({ ...playlist, picture_medium: 'http://insecure' })?.picture).toBeUndefined();
	});

	it("keeps a playlist's own description, tidied and cut, and leaves an empty one out", () => {
		expect(playlistTileFromDeezer({ ...playlist, description: ' All you need are some good friends\n and hits to sing along. ' })?.description).toBe(
			'All you need are some good friends and hits to sing along.'
		);
		expect(playlistTileFromDeezer({ ...playlist, description: '' })?.description).toBeUndefined();
		expect(playlistTileFromDeezer({ ...playlist, description: 7 })?.description).toBeUndefined();
		expect(playlistTileFromDeezer({ ...playlist, description: 'x'.repeat(LIST_DESCRIPTION_MAX + 9) })?.description).toHaveLength(LIST_DESCRIPTION_MAX);
	});

	it("names a playlist's page on Deezer", () => {
		expect(deezerPlaylistUrl('8847611602')).toBe('https://www.deezer.com/playlist/8847611602');
		expect(deezerPlaylistUrl('world')).toBeNull();
	});

	it('reads an open playlist: its songs in order, odd entries and copies left out', () => {
		const list = playlistFromDeezer(playlist);
		expect(list?.songs.map((song) => song.title)).toEqual(['One', 'Two']);
		expect(list?.count).toBe(2);
		expect(list?.duration).toBe(400);
		expect(playlistFromDeezer(null)).toBeNull();
	});

	it('reads genres without "All", which is the whole chart', () => {
		const tiles = genresFromDeezer({ data: [{ id: 0, name: 'All' }, { id: 132, name: 'Pop' }, { id: 'x', name: 'Odd' }, { id: 152 }] });
		expect(tiles.map((tile) => [tile.kind, tile.id, tile.title])).toEqual([['genre', '132', 'Pop']]);
		expect(genresFromDeezer(null)).toEqual([]);
	});

	it("reads a genre's chart", () => {
		const list = genreListFromDeezer({ id: 152, name: 'Rock' }, { data: [track(1, 'One', 'A')] });
		expect(list?.title).toBe('Rock');
		expect(list?.songs).toHaveLength(1);
		expect(genreListFromDeezer({ id: 0, name: 'All' }, { data: [] })).toBeNull();
	});

	it('adds a song not already queued at random, or any when all are', () => {
		const songs = [1, 2, 3].map((n) => ({ id: `s${n}`, title: `S${n}`, artist: 'A', duration: 100 })) as Song[];
		expect(randomSong(songs, (song) => song.id !== 's2', () => 0.99)?.id).toBe('s2');
		expect(randomSong(songs, () => true, () => 0.99)?.id).toBe('s3');
		expect(randomSong(songs, () => false, () => 0)?.id).toBe('s1');
		expect(randomSong([], () => false, () => 0)).toBeNull();
	});

	it("puts Deezer editors' playlists first in search, and leaves out tiny or unrelated ones", () => {
		const hit = (id: number, title: string, songs: number, owner: string) => ({ id, title, nb_tracks: songs, user: { name: owner } });
		const answer = {
			data: [
				hit(1, 'Abba', 2, 'Lentil'),
				hit(2, 'ABBA', 31, 'uvophuysen'),
				hit(3, '100% Abraham Mateo', 50, 'Deezer Artist Editor'),
				hit(4, '100% ABBA', 50, 'Deezer Artist Editor'),
				{ id: 5 },
				hit(6, 'abba', 31, 'uvophuysen')
			]
		};
		expect(playlistsFromSearch(answer, 'abba').map((tile) => tile.id)).toEqual(['4', '2']);
		expect(playlistsFromSearch(answer, 'abba', 1).map((tile) => tile.id)).toEqual(['4']);
		expect(playlistsFromSearch(answer, '  ')).toEqual([]);
		expect(playlistsFromSearch(null, 'abba')).toEqual([]);
	});
});
