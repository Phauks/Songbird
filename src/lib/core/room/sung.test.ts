import { describe, expect, it } from 'vitest';
import { foldSung, SUNG_SHOWN } from './sung.ts';
import type { QueueEntry } from './queue.ts';
import { DEMO_SONGS } from '../songs/songs.ts';

const entry = (id: string): QueueEntry => ({ id, song: DEMO_SONGS[0], singer: 'Ana', round: 0, addedAt: 0 });

describe('songs sung in the room', () => {
	it('shows the latest few (newest first, as the room keeps them) and folds the earlier ones', () => {
		const sung = ['g', 'f', 'e', 'd', 'c', 'b', 'a'].map(entry);
		const folded = foldSung(sung, false);
		expect(folded.rows.map((e) => e.id)).toEqual(['g', 'f', 'e']);
		expect(folded.earlier).toBe(4);
		expect(SUNG_SHOWN).toBe(3);
	});

	it('shows every song when open or when there are only a few', () => {
		const sung = ['d', 'c', 'b', 'a'].map(entry);
		expect(foldSung(sung, true)).toEqual({ rows: sung, earlier: 0 });
		expect(foldSung(sung.slice(0, 3), false)).toEqual({ rows: sung.slice(0, 3), earlier: 0 });
		expect(foldSung([], false)).toEqual({ rows: [], earlier: 0 });
	});
});
