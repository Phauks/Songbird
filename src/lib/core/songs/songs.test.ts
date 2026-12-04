import { describe, expect, it } from 'vitest';
import { DEMO_SONGS, searchSongs } from './songs.ts';

describe('searchSongs in other scripts', () => {
	// Invented titles: がっこう (school) and かっこう (cuckoo) differ only by a voicing mark.
	const jp = [{ ...DEMO_SONGS[0], id: 'jp', title: 'がっこう', artist: '夜行フェリーズ' }];

	it('keeps Japanese voicing marks apart', () => {
		expect(searchSongs('がっこう', jp)).toHaveLength(1);
		expect(searchSongs('かっこう', jp)).toHaveLength(0);
	});

	it('finds full-width text from half-width typing', () => {
		expect(searchSongs('ﾌｪﾘｰ', jp)).toHaveLength(1);
	});
});
