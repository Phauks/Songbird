import { describe, expect, it } from 'vitest';
import { awards, standings } from './standings.ts';
import type { SongTally, TallySinger } from './tally.ts';

let at = 0;
const song = (title: string, round: number, singers: TallySinger[], extra: Partial<SongTally> = {}): SongTally => ({
	entryId: title,
	songId: title,
	title,
	artist: 'X',
	at: ++at,
	round,
	singers,
	cheers: 0,
	votes: {},
	voteStyle: 'stars',
	voteUntil: 0,
	...extra
});
const s = (name: string, score: number | null, fair = score, more: Partial<TallySinger> = {}): TallySinger => ({ name, score, fair, ...more });

// Newest first, as the room keeps it.
const tally = [
	song('D', 1, [s('Ana', 70, 70)], { cheers: 1 }),
	song('C', 1, [s('Ben', 85, 80)], { cheers: 5, votes: { a: 5, b: 4 } }),
	song('B', 0, [s('Ben', 78, 86, { steadiness: 0.9 })]),
	song('A', 0, [s('Ana', 90, 84, { timing: 0.95, vibrato: 3 })], { cheers: 2 })
];

describe('leaderboard', () => {
	it("ranks by each person's best song-fair score by default", () => {
		expect(standings(tally, { rankBy: 'best', score: 'fair' }).map((x) => [x.place, x.name, x.value, x.song?.title])).toEqual([
			[1, 'Ben', 86, 'B'],
			[2, 'Ana', 84, 'A']
		]);
	});

	it('can rank by the plain score, the best three, or the total', () => {
		expect(standings(tally, { rankBy: 'best', score: 'plain' })[0]).toMatchObject({ name: 'Ana', value: 90 });
		expect(standings(tally, { rankBy: 'top3', score: 'plain' }).map((x) => [x.name, x.value])).toEqual([
			['Ben', 81.5],
			['Ana', 80]
		]);
		expect(standings(tally, { rankBy: 'total', score: 'plain' })[0]).toMatchObject({ name: 'Ben', value: 163, song: null });
	});

	it('gives 3, 2 and 1 points within each round of turns for placings', () => {
		// Round 0: Ben 86 beats Ana 84. Round 1: Ben 80 beats Ana 70.
		expect(standings(tally, { rankBy: 'total', score: 'placings' }).map((x) => [x.name, x.value])).toEqual([
			['Ben', 6],
			['Ana', 4]
		]);
	});

	it('can rank by cheers or crowd votes, which work with scoring off', () => {
		expect(standings(tally, { rankBy: 'cheers', score: 'fair' }).map((x) => [x.name, x.value])).toEqual([
			['Ben', 5],
			['Ana', 3]
		]);
		expect(standings(tally, { rankBy: 'votes', score: 'fair' })).toMatchObject([{ name: 'Ben', value: 4.5 }]);
		const unscored = [song('E', 0, [s('Cara', null)], { cheers: 2 })];
		expect(standings(unscored, { rankBy: 'best', score: 'fair' })).toEqual([]);
		expect(standings(unscored, { rankBy: 'cheers', score: 'fair' })).toMatchObject([{ name: 'Cara', value: 2 }]);
	});

	it('breaks ties by cheers, then by who sang first', () => {
		const tied = [song('G', 0, [s('Dan', 80)], { at: 20 }), song('F', 0, [s('Eve', 80)], { at: 10 })];
		expect(standings(tied, { rankBy: 'best', score: 'plain' }).map((x) => x.name)).toEqual(['Eve', 'Dan']);
		const cheered = [song('G', 0, [s('Dan', 80)], { cheers: 3, at: 20 }), song('F', 0, [s('Eve', 80)], { at: 10 })];
		expect(standings(cheered, { rankBy: 'best', score: 'plain' }).map((x) => x.name)).toEqual(['Dan', 'Eve']);
	});

	it('treats names that differ only in case or spaces as one person', () => {
		const same = [song('I', 1, [s(' ana ', 60)]), song('H', 0, [s('Ana', 75)])];
		expect(standings(same, { rankBy: 'best', score: 'plain' })).toMatchObject([{ name: ' ana ', value: 75, songs: 2 }]);
	});
});

describe('awards', () => {
	it('gives titles for steadiness, timing, vibrato and the crowd', () => {
		expect(awards(tally).map((a) => [a.kind, a.name, a.song.title])).toEqual([
			['steadiest', 'Ben', 'B'],
			['on-beat', 'Ana', 'A'],
			['vibrato', 'Ana', 'A'],
			['crowd', 'Ben', 'C']
		]);
	});

	it('gives the crowd title for cheers when nobody voted twice, and nothing on an empty night', () => {
		const cheers = [song('J', 0, [s('Ana', null)], { cheers: 4 }), song('K', 0, [s('Ben', null)], { cheers: 1, votes: { a: 5 } })];
		expect(awards(cheers)).toEqual([{ kind: 'crowd', name: 'Ana', song: { title: 'J', artist: 'X' } }]);
		expect(awards([])).toEqual([]);
	});
});
