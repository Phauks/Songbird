import { describe, expect, it } from 'vitest';
import { emptyLibrary, recordSung as record, setFavorite, type Library } from '../songs/library.ts';
import type { Song } from '../songs/songs.ts';
import { librarySongs, singersTonight, tasteOf, tonightCounts } from './taste.ts';

function recordSung(library: Library, e: { song: Song; singers: string[]; at: number; score?: number }): Library {
	const [singer, ...partners] = e.singers;
	return record(library, { id: `e${e.at}`, song: e.song, singer, partners, round: 0, addedAt: e.at }, e.at, { score: e.score });
}

const song = (id: string, artist: string): Song => ({ id, title: id, artist, duration: 200, colors: ['#000000', '#ffffff'] });

describe('taste', () => {
	it('reads favorites, songs sung and their artists for a person', () => {
		let library = setFavorite(emptyLibrary(), song('a', 'Mira Sol'), 'Maya', true, 1);
		library = recordSung(library, { song: song('b', 'Lumen Avenue'), singers: ['maya'], at: 2, score: 80 });
		library = recordSung(library, { song: song('b', 'Lumen Avenue'), singers: ['Maya'], at: 3, score: 90 });
		library = recordSung(library, { song: song('c', 'Duo'), singers: ['Maya', 'Sam'], at: 4, score: 95 });
		const taste = tasteOf(library, ['Maya']);
		expect([...taste.favorites]).toEqual(['a']);
		expect(taste.sung.get('b')).toBe(90);
		expect(taste.sung.get('c')).toBeNull();
		expect([...taste.artists.values()].sort()).toEqual(['Duo', 'Lumen Avenue', 'Mira Sol']);
		expect(tasteOf(library, ['Jo']).sung.size).toBe(0);
		expect(librarySongs(library).map((s) => s.key).sort()).toEqual(['a', 'b', 'c']);
	});

	it('counts tonight only while the night is going', () => {
		let library = recordSung(emptyLibrary(), { song: song('b', 'X'), singers: ['Ana'], at: 1000 });
		library = recordSung(library, { song: song('b', 'X'), singers: ['Ben', 'ana'], at: 2000 });
		expect(tonightCounts(library, 3000).get('b')).toBe(2);
		expect(singersTonight(library, 3000)).toEqual(['Ana', 'Ben']);
		expect(tonightCounts(library, 2000 + 7 * 3600_000).size).toBe(0);
	});
});
