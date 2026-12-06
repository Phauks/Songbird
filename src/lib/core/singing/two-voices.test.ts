import { describe, expect, it } from 'vitest';
import type { TimedLine } from '../ports.ts';
import type { MelodyNote } from './melody.ts';
import { melodyFor, secondNotes, togetherSpans, twoVoices } from './two-voices.ts';

const line = (start: number, end: number, together = false): TimedLine => ({
	words: [
		{ text: 'a', start, end: (start + end) / 2 },
		{ text: 'b', start: (start + end) / 2, end }
	],
	...(together ? { together } : {})
});
const note = (start: number, end: number, midi: number): MelodyNote => ({ start, end, midi, long: false });

// Low singer (blue) alone, high singer (orange) alone, then both at once.
const lines = [line(0, 4), line(5, 9), line(10, 14), line(11, 15, true)];
const colors = ['blue', 'orange', 'blue', 'orange'];
const notes = [note(0, 4, 52), note(5, 9, 66), note(10, 15, 54)];

describe('two singers at once', () => {
	it('finds the stretch where a line is sung over the one before', () => {
		expect(togetherSpans(lines)).toEqual([{ start: 11, end: 15, a: 2, b: 3 }]);
		expect(togetherSpans([line(0, 2), line(3, 4)])).toEqual([]);
	});

	it('keeps backing notes only inside that stretch', () => {
		const backing = [note(1, 3, 60), note(11, 14, 65)];
		expect(secondNotes({ backing }, lines)).toEqual([note(11, 14, 65)]);
		expect(secondNotes({}, lines)).toEqual([]);
	});

	it('gives the higher track to the singer who sings higher', () => {
		const backing = [note(11, 14, 65)];
		const [v] = twoVoices({ notes, backing }, lines, (i) => colors[i]);
		expect(v.lead).toBe('blue');
		expect(v.other).toBe('orange');
		expect(v.second).toEqual(backing);
		// When the lead stem holds the higher part, the colours swap.
		const swapped = twoVoices({ notes: [note(0, 4, 52), note(5, 9, 66), note(10, 15, 67)], backing: [note(11, 14, 53)] }, lines, (i) => colors[i]);
		expect(swapped[0].lead).toBe('orange');
	});

	it('gives each singer their own notes in the stretch', () => {
		const voices = twoVoices({ notes, backing: [note(11, 14, 65)] }, lines, (i) => colors[i]);
		expect(melodyFor({ notes }, voices, 'orange').notes).toEqual([note(0, 4, 52), note(5, 9, 66), note(11, 14, 65)]);
		expect(melodyFor({ notes }, voices, 'blue').notes).toBe(notes);
	});

	it('draws nothing for one singer or without backing notes', () => {
		expect(twoVoices({ notes, backing: [note(11, 14, 65)] }, lines, () => 'blue')).toEqual([]);
		expect(twoVoices({ notes }, lines, (i) => colors[i])).toEqual([]);
	});
});
