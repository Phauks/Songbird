import { describe, expect, it } from 'vitest';
import { cleanSeeds, mixSeedSongs, playlistPicks, playlistSeeds, PICK_SEEDS } from './playlist-picks.ts';
import type { Song } from './songs.ts';

const song = (id: string, artist = 'Artist'): Song => ({ id: `deezer:${id}`, title: `Song ${id}`, artist, duration: 200, colors: ['#000000', '#ffffff'] });

describe('playlistSeeds', () => {
	it('names the artists with the most songs first, ties in saved order', () => {
		const songs = [song('1', 'ABBA'), song('2', 'Queen'), song('3', 'queen '), song('4', 'Cher'), song('5', '')];
		expect(playlistSeeds(songs)).toEqual(['Queen', 'ABBA', 'Cher']);
		expect(playlistSeeds(songs, 1)).toEqual(['Queen']);
	});
});

describe('cleanSeeds', () => {
	it('trims, drops repeats and odd values, and stops at the most seeds', () => {
		expect(cleanSeeds([' ABBA ', 'abba', 7, '', 'Queen'])).toEqual(['ABBA', 'Queen']);
		expect(cleanSeeds(Array.from({ length: 9 }, (_, i) => `Artist ${i}`))).toHaveLength(PICK_SEEDS);
	});
});

describe('playlistPicks', () => {
	it('takes one song from each seed in turn, without songs the playlist holds or repeats', () => {
		const groups = [
			[song('1'), song('2'), song('3')],
			[song('4'), song('1'), song('5')]
		];
		expect(playlistPicks(groups, [song('2')]).map((s) => s.id)).toEqual(['deezer:1', 'deezer:4', 'deezer:3', 'deezer:5']);
		expect(playlistPicks(groups, [], 2).map((s) => s.id)).toEqual(['deezer:1', 'deezer:4']);
		expect(playlistPicks([], [])).toEqual([]);
	});

	it('knows a song under another catalogue id by its artist and title', () => {
		const held: Song = { ...song('1', 'The Killers'), title: 'Mr. Brightside' };
		const other: Song = { ...song('99', 'the killers'), title: 'Mr. Brightside (Remastered 2013)' };
		const fresh: Song = { ...song('98', 'The Killers'), title: 'Somebody Told Me' };
		expect(playlistPicks([[other, fresh, { ...fresh, id: 'deezer:97' }]], [held]).map((s) => s.id)).toEqual(['deezer:98']);
	});
});

describe('mixSeedSongs', () => {
	it('offers a song by a like artist, then one by the seed, in turn', () => {
		const mixed = mixSeedSongs([song('a1'), song('a2')], [[song('b1'), song('b2')], [song('c1')]]);
		expect(mixed.map((s) => s.id)).toEqual(['deezer:b1', 'deezer:a1', 'deezer:c1', 'deezer:a2', 'deezer:b2']);
	});
});
