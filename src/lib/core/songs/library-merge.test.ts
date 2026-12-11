import { describe, expect, it } from 'vitest';
import { emptyLibrary, type Library } from './library.ts';
import { mergeLibraries } from './library-merge.ts';
import { makePlaylist, MAX_PLAYLISTS } from './playlists.ts';

function song(key: string) {
	return { key, catalogId: `deezer:${key}`, title: key, artist: 'A', duration: 200, colors: ['#000000', '#ffffff'] as const };
}

describe('mergeLibraries', () => {
	it('adds the device library to the account library without losing either', () => {
		const account: Library = {
			...emptyLibrary(),
			songs: { a: song('a') },
			favorites: [{ key: 'a', by: ['Trevor'], at: 10 }],
			nights: [{ id: 'n1', startedAt: 100, lastAt: 200, sung: [{ key: 'a', singers: ['Trevor'], at: 150 }] }],
			recapped: null
		};
		const device: Library = {
			...emptyLibrary(),
			songs: { a: { ...song('a'), title: 'other' }, b: song('b') },
			favorites: [
				{ key: 'a', by: ['Sam'], at: 30 },
				{ key: 'b', by: ['Sam'], at: 20 }
			],
			nights: [
				{ id: 'n1', startedAt: 90, lastAt: 210, sung: [{ key: 'b', singers: ['Sam'], at: 205 }, { key: 'a', singers: ['Trevor'], at: 150 }] },
				{ id: 'n0', startedAt: 10, lastAt: 20, sung: [{ key: 'b', singers: ['Sam'], at: 15 }] }
			],
			recapped: 'n0'
		};
		const merged = mergeLibraries(account, device);
		expect(merged.songs.a.title).toBe('a');
		expect(merged.songs.b).toBeDefined();
		expect(merged.favorites).toEqual([
			{ key: 'a', by: ['Trevor', 'Sam'], at: 30 },
			{ key: 'b', by: ['Sam'], at: 20 }
		]);
		expect(merged.nights.map((night) => night.id)).toEqual(['n1', 'n0']);
		expect(merged.nights[0]).toMatchObject({ startedAt: 90, lastAt: 210 });
		expect(merged.nights[0].sung.map((entry) => entry.at)).toEqual([205, 150]);
		expect(merged.recapped).toBe('n0');
	});

	it('keeps the playlist cap, account playlists first', () => {
		let account = emptyLibrary().playlists;
		for (let i = 0; i < MAX_PLAYLISTS; i++) {
			const made = makePlaylist(account, `a${i}`, `A ${i}`, 'Trevor', i);
			if (made.ok) account = made.playlists;
		}
		const device = makePlaylist([], 'd1', 'Device', 'Sam', 0);
		const merged = mergeLibraries({ ...emptyLibrary(), playlists: account }, { ...emptyLibrary(), playlists: device.ok ? device.playlists : [] });
		expect(merged.playlists).toHaveLength(MAX_PLAYLISTS);
		expect(merged.playlists.some((p) => p.id === 'd1')).toBe(false);
		const room = mergeLibraries(emptyLibrary(), { ...emptyLibrary(), playlists: device.ok ? device.playlists : [] });
		expect(room.playlists.map((p) => p.id)).toEqual(['d1']);
	});
});
