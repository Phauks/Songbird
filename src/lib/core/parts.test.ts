import { describe, expect, it } from 'vitest';
import {
	attachParts,
	blocks,
	carryCast,
	castFor,
	defaultCast,
	makeParts,
	parseSongParts,
	partsAt,
	partsNamedIn,
	repeatedLines,
	setLineParts,
	singingRanges,
	sings,
	takeTurnsByLine,
	takeTurnsByVerse,
	type PartLine
} from './parts.ts';

const at = (text: string, start: number, section?: string): PartLine => ({ text, start, end: start + 3, section });

// Invented lyrics: verse, verse, chorus x2, verse, chorus.
const song: PartLine[] = [
	at('Platform nine, the last train late', 10),
	at("You were reading someone else's name", 14),
	at('I saw you by the station light', 24),
	at('So I said it anyway', 28),
	at('Two strangers, singing the same', 34),
	at('Two strangers, out of the rain', 38),
	at('Tell me where you are going', 50),
	at('Somewhere with the windows open', 54),
	at('Two strangers, singing the same', 64),
	at('Two strangers, out of the rain', 68)
];

describe('parts', () => {
	it('names parts after the catalogue singers, or by letter', () => {
		expect(makeParts(2, ['Ivy', 'Theo']).map((p) => p.label)).toEqual(["Ivy's part", "Theo's part"]);
		expect(makeParts(3, ['Ivy']).map((p) => p.id + ' ' + p.label)).toEqual(["A Ivy's part", 'B Part B', 'C Part C']);
		expect(makeParts(20)).toHaveLength(8);
	});

	it('finds repeated lines and chorus labels', () => {
		expect(repeatedLines(song)).toEqual([false, false, false, false, true, true, false, false, true, true]);
		expect(repeatedLines([at('Once only', 0, 'Chorus')])).toEqual([true]);
		// Case and punctuation do not matter.
		expect(repeatedLines([at('Oh, yeah!', 0), at('oh yeah', 5)])).toEqual([true, true]);
	});

	it('splits verses at gaps, labels and chorus edges', () => {
		expect(blocks(song)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
		expect(blocks([at('a', 0, 'Verse 1'), at('b', 3.5, 'Verse 1'), at('c', 7, 'Verse 2')])).toEqual([0, 0, 1]);
	});

	it('takes turns by verse with everyone on the chorus', () => {
		const parts = makeParts(2);
		const result = takeTurnsByVerse(song, parts);
		expect(result.lines.map((l) => l.parts.join('') || 'all')).toEqual(['A', 'A', 'B', 'B', 'all', 'all', 'A', 'A', 'all', 'all']);
		expect(result.source).toBe('rule');
		const noChorus = takeTurnsByVerse(song, parts, { everyoneOnChorus: false });
		expect(noChorus.lines.map((l) => l.parts.join(''))).toEqual(['A', 'A', 'B', 'B', 'A', 'A', 'B', 'B', 'A', 'A']);
	});

	it('takes turns by line, for any number of parts', () => {
		const result = takeTurnsByLine(song.slice(0, 4), makeParts(3));
		expect(result.lines.map((l) => l.parts.join(''))).toEqual(['A', 'B', 'C', 'A']);
	});

	it('follows a section label that names a singer', () => {
		const parts = makeParts(2, ['Ivy', 'Theo']);
		expect(partsNamedIn('Verse 2: Theo', parts)).toEqual(['B']);
		expect(partsNamedIn('Chorus: Ivy & Theo', parts)).toEqual(['A', 'B']);
		expect(partsNamedIn('Bridge: Both', parts)).toEqual([]);
		expect(partsNamedIn('Verse 1', parts)).toBeNull();
		expect(partsNamedIn('Verse 1: Someone else', parts)).toBeNull();
		const lines = [at('first', 0, 'Verse 1: Theo'), at('second', 3, 'Verse 1: Theo')];
		expect(takeTurnsByVerse(lines, parts).lines.map((l) => l.parts)).toEqual([['B'], ['B']]);
	});

	it('keeps saved parts when lyrics are re-timed or a line is added', () => {
		const saved = setLineParts(takeTurnsByVerse(song, makeParts(2)), 1, ['B']);
		const retimed = song.map((l) => ({ ...l, start: l.start + 2 }));
		expect(attachParts(saved, retimed).lines).toEqual(saved.lines);
		const added = [at('A brand new first line', 5), ...song];
		const moved = attachParts(saved, added);
		expect(moved.lines[0]).toEqual({ text: 'A brand new first line', parts: [], unsure: true });
		expect(moved.lines.slice(1).map((l) => l.parts)).toEqual(saved.lines.map((l) => l.parts));
	});

	it('sets a line by hand, including a switch mid-line, and drops unknown parts', () => {
		const start = takeTurnsByLine(song.slice(0, 2), makeParts(2));
		const edited = setLineParts(start, 0, ['A', 'Z'], 3, ['B']);
		expect(edited.lines[0]).toEqual({ text: song[0].text, parts: ['A'], switchAt: 3, then: ['B'] });
		expect(edited.source).toBe('saved');
		expect(partsAt(edited.lines[0], 2)).toEqual(['A']);
		expect(partsAt(edited.lines[0], 3)).toEqual(['B']);
		expect(setLineParts(start, 9, ['A'])).toBe(start);
	});

	it('casts singers onto parts for duets, groups and solos', () => {
		const two = makeParts(2);
		expect(defaultCast(2, two)).toEqual([['A'], ['B']]);
		expect(defaultCast(4, two)).toEqual([['A'], ['B'], ['A'], ['B']]);
		expect(defaultCast(1, two)).toEqual([['A', 'B']]);
		expect(defaultCast(2, makeParts(3))).toEqual([['A', 'C'], ['B']]);
		expect(defaultCast(2, [])).toEqual([[], []]);
		expect(castFor(3, two, [['B'], ['A', 'Q']])).toEqual([['B'], ['A'], ['A']]);
		// Null is unchosen (default); an empty list is "Everyone lines only".
		expect(castFor(3, two, [null, [], null])).toEqual([['A'], [], ['A']]);
	});

	it('carries parts with people when the host changes singers', () => {
		const cast = [['A'], ['B'], []];
		// Jonah replaced by Sam in slot 1: Sam takes Part B. Maya stays on A, Priya stays on everyone lines.
		expect(carryCast(['Maya', 'Jonah', 'Priya'], cast, ['Maya', 'Sam', 'Priya'])).toEqual([['A'], ['B'], []]);
		// Reordered names keep their own parts; names compare without case.
		expect(carryCast(['Maya', 'Jonah'], [['A'], ['B']], ['jonah', 'MAYA'])).toEqual([['B'], ['A']]);
		// A newcomer in a slot whose singer is still in the song starts unset.
		expect(carryCast(['Maya', 'Jonah'], [['A'], ['B']], ['Lee', 'Maya', 'Jonah'])).toEqual([null, ['A'], ['B']]);
		// A removed singer's parts drop.
		expect(carryCast(['Maya', 'Jonah', 'Priya'], [['A'], ['B'], []], ['Maya', 'Priya'])).toEqual([['A'], []]);
		expect(carryCast(['Maya'], undefined, ['Lee'])).toBeUndefined();
	});

	it('scores each singer only on their own words', () => {
		const lines = song.slice(0, 3);
		let parts = takeTurnsByLine(lines, makeParts(2), { everyoneOnChorus: false });
		parts = setLineParts(parts, 2, [], 2, ['B']);
		const timed = lines.map((l) => ({ words: [0, 1, 2, 3].map((k) => ({ start: l.start + k * 0.5, end: l.start + k * 0.5 + 0.5 })) }));
		const cast = [['A'], ['B']];
		expect(sings(cast, 0, parts.lines[1])).toBe(false);
		expect(singingRanges(parts, timed, cast, 0)).toEqual([[10, 12], [24, 25]]);
		expect(singingRanges(parts, timed, cast, 1)).toEqual([[14, 16], [24, 26]]);
	});

	it('reads only well-formed parts files', () => {
		const good = takeTurnsByVerse(song, makeParts(2, ['Ivy', 'Theo']));
		expect(parseSongParts(JSON.parse(JSON.stringify(good)))).toEqual(good);
		expect(parseSongParts({ ...good, version: 2 })).toBeNull();
		expect(parseSongParts({ ...good, lines: [{ text: 'x', parts: ['Q'] }] })).toBeNull();
		expect(parseSongParts({ ...good, lines: [{ text: 'x', parts: ['A'], switchAt: 0, then: ['B'] }] })).toBeNull();
		expect(parseSongParts({ ...good, parts: [{ id: 'AA', label: 'x' }] })).toBeNull();
		expect(parseSongParts(null)).toBeNull();
	});
});
