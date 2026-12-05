import { describe, expect, it } from 'vitest';
import { historySessions, historySingers, historyStats, mostSung, randomHistorySong } from './history.ts';
import type { NightView, SungView } from './library.ts';
import { DEMO_SONGS } from './songs.ts';

const [a, b, c] = DEMO_SONGS;
const sung = (song: (typeof DEMO_SONGS)[number], singers: string[], at: number, score?: number): SungView => ({ song, singers, at, ...(score === undefined ? {} : { score }) });

// Newest first, as the library sends them.
const nights: NightView[] = [
	{ id: 'n2', startedAt: 2000, lastAt: 2300, sung: [sung(a, ['Maya'], 2300, 80), sung(b, ['Ben', 'jo'], 2200), sung(a, ['Jo'], 2100, 91)] },
	{ id: 'empty', startedAt: 1500, lastAt: 1500, sung: [] },
	{ id: 'n1', startedAt: 1000, lastAt: 1200, sung: [sung(c, ['maya'], 1200), sung(b, ['Ben'], 1100)] }
];

describe('history', () => {
	it('counts songs, sessions with songs and singers (names count once whatever the case)', () => {
		expect(historyStats(nights)).toEqual({ songs: 5, sessions: 2, singers: 3 });
		expect(historyStats([])).toEqual({ songs: 0, sessions: 0, singers: 0 });
	});

	it('lists singers with the most songs first, in the newest spelling', () => {
		expect(historySingers(nights)).toEqual(['Maya', 'Ben', 'jo']);
	});

	it('keeps every session for everyone and only one person’s songs for them, dropping empty sessions', () => {
		expect(historySessions(nights, null).map((night) => night.id)).toEqual(['n2', 'n1']);
		const ben = historySessions(nights, 'ben');
		expect(ben.map((night) => night.id)).toEqual(['n2', 'n1']);
		expect(ben[0].sung.map((entry) => entry.song.id)).toEqual([b.id]);
		expect(historySessions(nights, 'Nobody')).toEqual([]);
	});

	it('ranks songs by times sung, then by the latest, with singers and the best score', () => {
		const top = mostSung(nights);
		expect(top.map((item) => [item.song.id, item.times])).toEqual([
			[a.id, 2],
			[b.id, 2],
			[c.id, 1]
		]);
		expect(top[0]).toMatchObject({ singers: ['Maya', 'Jo'], lastAt: 2300, best: 91 });
		expect(top[1].singers).toEqual(['Ben', 'jo']);
		expect(top[1].best).toBeUndefined();
	});

	it('ranks only one person’s songs when asked', () => {
		expect(mostSung(nights, 'MAYA').map((item) => [item.song.id, item.times])).toEqual([
			[a.id, 1],
			[c.id, 1]
		]);
	});

	it('picks one song at random, each song once whatever its count', () => {
		expect(randomHistorySong(nights, null, () => 0)?.id).toBe(a.id);
		expect(randomHistorySong(nights, null, () => 0.999)?.id).toBe(c.id);
		expect(randomHistorySong(nights, 'Ben', () => 0.5)?.id).toBe(b.id);
		expect(randomHistorySong([], null)).toBeNull();
	});
});
