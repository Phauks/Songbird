import { describe, expect, it } from 'vitest';
import { keeper, steady } from './steady.ts';

describe('steady', () => {
	it('hands back the old value when nothing changed', () => {
		const prev = { lines: [{ index: 1, words: [{ text: 'a', progress: 1 }] }], current: true };
		const next = { lines: [{ index: 1, words: [{ text: 'a', progress: 1 }] }], current: true };
		expect(steady(prev, next)).toBe(prev);
	});

	it('keeps the parts that did not change and takes the new ones', () => {
		const prev = [
			{ index: 1, words: [{ progress: 1 }] },
			{ index: 2, words: [{ progress: 0.2 }, { progress: 0 }] }
		];
		const next = [
			{ index: 1, words: [{ progress: 1 }] },
			{ index: 2, words: [{ progress: 0.4 }, { progress: 0 }] }
		];
		const out = steady(prev, next);
		expect(out).toEqual(next);
		expect(out).not.toBe(prev);
		expect(out[0]).toBe(prev[0]);
		expect(out[1].words[1]).toBe(prev[1].words[1]);
		expect(out[1].words[0]).toBe(next[1].words[0]);
	});

	it('sees a different length, a new key or a missing key as a change', () => {
		expect(steady([1, 2], [1, 2, 3])).toEqual([1, 2, 3]);
		expect(steady<Record<string, number>>({ a: 1 }, { a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
		const prev: Record<string, number> = { a: 1, b: 2 };
		expect(steady(prev, { a: 1 })).not.toBe(prev);
	});

	it('looks inside Maps', () => {
		const prev = new Map([[1, { look: 'past' }], [2, { look: 'now' }]]);
		expect(steady(prev, new Map([[1, { look: 'past' }], [2, { look: 'now' }]]))).toBe(prev);
		const out = steady(prev, new Map([[1, { look: 'past' }], [2, { look: 'part' }]]));
		expect(out).not.toBe(prev);
		expect(out.get(1)).toBe(prev.get(1));
	});

	it('compares other objects by identity and numbers by Object.is', () => {
		const date = new Date(0);
		expect(steady(date, new Date(0))).not.toBe(date);
		expect(steady({ n: NaN }, { n: NaN })).toEqual({ n: NaN });
		const prev = { n: NaN };
		expect(steady(prev, { n: NaN })).toBe(prev);
	});
});

describe('keeper', () => {
	it('remembers the last value it gave', () => {
		const keep = keeper<{ t: number }[]>();
		const first = keep([{ t: 1 }]);
		expect(keep([{ t: 1 }])).toBe(first);
		const second = keep([{ t: 2 }]);
		expect(second).not.toBe(first);
		expect(keep([{ t: 2 }])).toBe(second);
	});
});
