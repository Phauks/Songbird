import { describe, expect, it } from 'vitest';
import { historyByDay, historyCount, historySingers, mostSung } from './history.ts';
import type { NightView, SungView } from './library.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Days in UTC, so the test does not depend on the machine's time zone. */
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

function sung(title: string, at: number, singers: string[] = ['Maya'], score?: number): SungView {
	return { song: { id: title, title, artist: 'Artist', duration: 200, colors: ['#000000', '#ffffff'] }, singers, at, ...(score === undefined ? {} : { score }) };
}

function night(id: string, entries: SungView[]): NightView {
	return { id, startedAt: entries.at(-1)?.at ?? 0, lastAt: entries[0]?.at ?? 0, sung: entries };
}

describe('historyByDay', () => {
	const base = Date.UTC(2026, 11, 9, 20);

	it('puts every song under its day, newest first', () => {
		const days = historyByDay([night('b', [sung('Three', base + DAY + HOUR), sung('Two', base + DAY)]), night('a', [sung('One', base)])], dayOf);
		expect(days.map((day) => [day.day, day.sung.map((entry) => entry.song.title)])).toEqual([
			['2026-12-10', ['Three', 'Two']],
			['2026-12-09', ['One']]
		]);
		expect(days[0].at).toBe(base + DAY + HOUR);
	});

	it('joins two sessions on one day and splits a session that runs past midnight', () => {
		const late = Date.UTC(2026, 11, 9, 23, 50);
		const days = historyByDay([night('b', [sung('After', late + 20 * 60_000), sung('Before', late)]), night('a', [sung('Early', base)])], dayOf);
		expect(days.map((day) => day.sung.map((entry) => entry.song.title))).toEqual([['After'], ['Before', 'Early']]);
	});

	it('gives no days for no songs', () => {
		expect(historyByDay([night('a', [])], dayOf)).toEqual([]);
	});
});

describe('historyCount', () => {
	it('counts the songs of every session', () => {
		expect(historyCount([night('a', [sung('One', 1), sung('Two', 2)]), night('b', [sung('Three', 3)])])).toBe(3);
	});
});

describe('singers and most sung', () => {
	// Newest first, as the library sends them.
	const nights: NightView[] = [
		night('n2', [sung('A', 2300, ['Maya'], 80), sung('B', 2200, ['Ben', 'jo']), sung('A', 2100, ['Jo'], 91)]),
		night('empty', []),
		night('n1', [sung('C', 1200, ['maya']), sung('B', 1100, ['Ben'])])
	];

	it('lists singers with the most songs first, in the newest spelling, each once whatever the case', () => {
		expect(historySingers(nights)).toEqual(['Maya', 'Ben', 'jo']);
		expect(historySingers([night('x', [sung('A', 1, ['', '  '])])])).toEqual([]);
	});

	it('ranks songs by times sung, then by the latest, with the best score', () => {
		const top = mostSung(nights);
		expect(top.map((item) => [item.song.id, item.times])).toEqual([
			['A', 2],
			['B', 2],
			['C', 1]
		]);
		expect(top[0]).toMatchObject({ lastAt: 2300, best: 91 });
		expect(top[1].best).toBeUndefined();
	});

	it('ranks only the songs of one person when asked', () => {
		expect(mostSung(nights, 'MAYA').map((item) => [item.song.id, item.times])).toEqual([
			['A', 1],
			['C', 1]
		]);
		expect(mostSung(nights, 'Nobody')).toEqual([]);
	});

	it('shows only the songs of one person under their days when asked', () => {
		const days = historyByDay(nights, () => 'day', 'ben');
		expect(days).toHaveLength(1);
		expect(days[0].sung.map((entry) => entry.song.id)).toEqual(['B', 'B']);
	});
});
