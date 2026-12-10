import { describe, expect, it } from 'vitest';
import { expectedTiming, foundFromFetch, foundFromRecord, lrclibSync, pickLrclib } from './found.ts';

const synced = '[00:01.00] Is this the real life\n[00:04.50] Is this just fantasy\n\n[00:08.00]';
const entry = (id: number, duration: number, extra: Record<string, unknown> = {}) => ({
	id,
	duration,
	instrumental: false,
	plainLyrics: 'Is this the real life\nIs this just fantasy',
	syncedLyrics: synced,
	hasWordSync: false,
	...extra
});

describe('foundFromRecord', () => {
	it('reads line times, word times and counts from an LRCLIB entry', () => {
		expect(foundFromRecord(entry(63721, 355, { hasWordSync: true }), 355)).toEqual({
			found: true,
			instrumental: false,
			lrclibId: 63721,
			lrclibSeconds: 355,
			lineTimes: true,
			wordTimes: true,
			lines: 2,
			words: 9,
			expected: 'good'
		});
	});

	it('falls back to the plain words when there are no line times', () => {
		const f = foundFromRecord(entry(7, 238, { syncedLyrics: null, hasWordSync: true }), 238);
		expect(f).toMatchObject({ lineTimes: false, wordTimes: false, lines: 2, words: 9, expected: 'fair' });
	});

	it('knows an instrumental and no entry', () => {
		expect(foundFromRecord({ id: 3, duration: 100, instrumental: true }, 100)).toMatchObject({ found: true, instrumental: true, expected: 'none' });
		expect(foundFromRecord(null, 100)).toMatchObject({ found: false, expected: 'none' });
	});
});

describe('lrclibSync', () => {
	it('says in one word what LRCLIB has', () => {
		expect(lrclibSync(foundFromRecord(entry(1, 100, { hasWordSync: true }), 100))).toBe('words');
		expect(lrclibSync(foundFromRecord(entry(1, 100), 100))).toBe('lines');
		expect(lrclibSync(foundFromRecord(entry(1, 100, { syncedLyrics: null }), 100))).toBe('plain');
		expect(lrclibSync(foundFromRecord({ id: 3, duration: 100, instrumental: true }, 100))).toBe('instrumental');
		expect(lrclibSync(foundFromRecord(null, 100))).toBe('none');
	});
});

describe('foundFromFetch', () => {
	it('reads what song prep kept', () => {
		const fetched = {
			found: true,
			instrumental: false,
			lrclibId: 42,
			lrclibDuration: 61,
			synced: true,
			lines: [
				{ text: 'one two', start: 1, words: [1, 1.4] },
				{ text: '', start: 3 },
				{ text: 'three', start: 4 }
			]
		};
		expect(foundFromFetch(fetched, 60)).toEqual({
			found: true,
			instrumental: false,
			lrclibId: 42,
			lrclibSeconds: 61,
			lineTimes: true,
			wordTimes: true,
			lines: 2,
			words: 3,
			expected: 'good'
		});
	});

	it('treats a missed lookup as nothing found', () => {
		expect(foundFromFetch({ found: false }, 60)).toMatchObject({ found: false, expected: 'none' });
		expect(foundFromFetch(null, 60).found).toBe(false);
	});
});

describe('expectedTiming', () => {
	const base = { found: true, instrumental: false, lineTimes: true, lines: 10 };
	it('is good with line times, fair with plain words or another length, none with nothing to time', () => {
		expect(expectedTiming({ ...base, lrclibSeconds: 200 }, 205)).toBe('good');
		expect(expectedTiming({ ...base, lrclibSeconds: 200 }, 215)).toBe('fair');
		expect(expectedTiming({ ...base, lineTimes: false }, 200)).toBe('fair');
		expect(expectedTiming({ ...base, lines: 0 }, 200)).toBe('none');
		expect(expectedTiming({ ...base, found: false }, 200)).toBe('none');
	});
});

describe('pickLrclib (lyrics/src/lrclib.rs find)', () => {
	it('keeps an exact match that has word starts or is instrumental', () => {
		const exact = entry(1, 200, { hasWordSync: true });
		expect(pickLrclib(exact, [entry(2, 200, { hasWordSync: true })], 200)).toBe(exact);
		const none = { id: 9, duration: 200, instrumental: true };
		expect(pickLrclib(none, [], 200)).toBe(none);
	});

	it('swaps an exact match for a same-length copy with word starts', () => {
		const copy = entry(2, 201.5, { hasWordSync: true });
		expect(pickLrclib(entry(1, 200), [entry(3, 199), copy, entry(4, 215, { hasWordSync: true })], 200)).toBe(copy);
		const exact = entry(1, 200);
		expect(pickLrclib(exact, [entry(4, 215, { hasWordSync: true })], 200)).toBe(exact);
	});

	it('picks from the search as song prep does with no exact match', () => {
		// lrclib.rs pick_prefers_close_synced, pick_falls_back_to_closest_plain, pick_prefers_word_timed_of_the_same_length
		const plain = (id: number, d: number) => entry(id, d, { syncedLyrics: null });
		expect((pickLrclib(null, [plain(1, 200), entry(2, 260), entry(3, 204)], 201) as { id: number }).id).toBe(3);
		expect((pickLrclib(null, [plain(1, 200), entry(2, 260)], 201) as { id: number }).id).toBe(1);
		expect((pickLrclib(null, [entry(3, 201), entry(5, 215, { hasWordSync: true }), entry(4, 203, { hasWordSync: true })], 201) as { id: number }).id).toBe(4);
		expect(pickLrclib(null, [], 201)).toBeNull();
	});
});
