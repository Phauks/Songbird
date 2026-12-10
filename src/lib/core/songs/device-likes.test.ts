import { describe, expect, it } from 'vitest';
import { isDeviceLiked, likedSongs, readDeviceLikes, setDeviceLike, writeDeviceLikes } from './device-likes.ts';
import { DEMO_SONGS } from './songs.ts';

const [a, b] = DEMO_SONGS;

describe("a guest's likes on their own device", () => {
	it('likes a song once, newest first, and unlikes it', () => {
		let likes = setDeviceLike([], a, true, 1);
		likes = setDeviceLike(likes, b, true, 2);
		likes = setDeviceLike(likes, a, true, 3);
		expect(likedSongs(likes).map((song) => song.id)).toEqual([b.id, a.id]);
		expect(likes.map((like) => like.at)).toEqual([2, 1]);
		expect(isDeviceLiked(likes, a)).toBe(true);
		likes = setDeviceLike(likes, a, false, 4);
		expect(isDeviceLiked(likes, a)).toBe(false);
		expect(setDeviceLike(likes, a, false, 5)).toEqual(likes);
	});

	it('knows the same song from another catalogue entry by its ISRC', () => {
		const likes = setDeviceLike([], { ...a, isrc: 'SEAYD7601020' }, true, 1);
		expect(isDeviceLiked(likes, { ...b, isrc: 'seayd7601020' })).toBe(true);
	});

	it('keeps no art and only what the library keeps of a song', () => {
		const likes = setDeviceLike([], { ...a, art: 'https://cdn-images.dzcdn.net/a.jpg', album: 'An album' }, true, 1);
		expect(Object.keys(likes[0].song).sort()).toEqual(['artist', 'catalogId', 'colors', 'duration', 'key', 'title']);
		expect(likedSongs(likes)[0]).toEqual({ id: a.id, title: a.title, artist: a.artist, duration: a.duration, colors: a.colors });
	});

	it('reads back what it wrote and drops anything malformed', () => {
		const likes = setDeviceLike(setDeviceLike([], a, true, 1), b, true, 2);
		expect(readDeviceLikes(writeDeviceLikes(likes))).toEqual(likes);
		expect(readDeviceLikes(null)).toEqual([]);
		expect(readDeviceLikes('not json')).toEqual([]);
		expect(readDeviceLikes('{"song":1}')).toEqual([]);
		const mixed = JSON.stringify([likes[0], { song: { key: 'x' }, at: 1 }, 'junk', likes[0], { song: likes[1].song }]);
		expect(readDeviceLikes(mixed)).toEqual([likes[0]]);
	});
});
