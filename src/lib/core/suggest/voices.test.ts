import { describe, expect, it } from 'vitest';
import {
	addRangeCheck,
	emptyBook,
	entryOf,
	forget,
	forgetOldNights,
	learn,
	notForMe,
	parseBook,
	singerId,
	voiceViews
} from './voices.ts';
import type { MelodyNote } from '../singing/melody.ts';

const notes: MelodyNote[] = [50, 52, 55].map((midi, i) => ({ start: i, end: i + 1, midi, long: false }));
function performance(at: number) {
	const frames = [];
	for (let t = 0; t < 3; t += 0.01) frames.push({ t, midi: notes[Math.floor(t)].midi });
	return { melody: { notes, tuningCents: 0 }, frames, keyShift: 0, strictness: 'normal' as const, hop: 0.01, at };
}

describe('voice book', () => {
	it('keeps one entry per person whatever the spacing or case of their name', () => {
		let book = learn(emptyBook(), 'Ana ', performance(1000));
		book = learn(book, 'ana', performance(2000));
		expect(Object.keys(book.singers)).toEqual([singerId('ANA')]);
		expect(entryOf(book, 'Ana')?.songs).toBe(2);
		expect(entryOf(book, 'Ana')?.voice.asked[50]).toBeGreaterThan(1.9);
	});

	it('seeds from a range check without wiping out real singing', () => {
		let book = addRangeCheck(emptyBook(), 'Sam', 60, 48, 0);
		expect(entryOf(book, 'Sam')?.rangeCheck).toBe(true);
		expect(entryOf(book, 'Sam')?.voice.asked[48]).toBe(2);
		book = learn(book, 'Sam', performance(1000));
		book = addRangeCheck(book, 'Sam', 48, 49, 2000);
		expect(entryOf(book, 'Sam')?.voice.asked[50]).toBeGreaterThan(2.9);
		expect(entryOf(book, 'Sam')?.songs).toBe(1);
	});

	it('hides songs and forgets people', () => {
		let book = notForMe(emptyBook(), 'Jo', 'isrc:X', 0);
		book = notForMe(book, 'Jo', 'isrc:X', 0);
		expect(entryOf(book, 'Jo')?.notForMe).toEqual(['isrc:X']);
		expect(entryOf(forget(book, 'JO'), 'Jo')).toBeNull();
	});

	it('forgets last night only with Tonight only', () => {
		const book = learn(learn(emptyBook(), 'Old', performance(0)), 'New', performance(10_000));
		expect(Object.keys(forgetOldNights(book, 'always', 50_000, 20_000).singers)).toHaveLength(2);
		expect(Object.keys(forgetOldNights(book, 'night', 25_000, 20_000).singers)).toEqual([singerId('New')]);
	});

	it('reads back what it saved and drops anything broken', () => {
		const book = learn(emptyBook(), 'Maya', performance(5));
		const again = parseBook(JSON.parse(JSON.stringify(book)));
		expect(again).toEqual(book);
		expect(parseBook({ v: 1, singers: { maya: { name: 'Someone else', voice: book.singers.maya.voice } } }).singers).toEqual({});
		expect(parseBook('nope')).toEqual(emptyBook());
	});

	it('lists singers, most recently heard first, with their range', () => {
		const book = learn(addRangeCheck(emptyBook(), 'A', 50, 60, 0), 'B', performance(100));
		const views = voiceViews(book);
		expect(views.map((v) => v.name)).toEqual(['B', 'A']);
		expect(views[1].summary?.floor).toBe(50);
	});
});
