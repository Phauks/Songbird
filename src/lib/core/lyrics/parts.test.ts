import { describe, expect, it } from 'vitest';
import {
	attachParts,
	nextTag,
	partLines,
	partsFor,
	wordSlots,
	labelTurns,
	namesIn,
	partsFromLabels,
	partsFromSingers,
	blocks,
	carryCast,
	castFor,
	defaultCast,
	makeParts,
	parseSongParts,
	partsAt,
	repeatedLines,
	setLineParts,
	singingRanges,
	singerRanges,
	lineSingers,
	whoSings,
	soloSlot,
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
		expect(makeParts(2, ['Ivy', 'Theo']).map((p) => p.label)).toEqual(['Ivy', 'Theo']);
		expect(makeParts(3, ['Ivy']).map((p) => p.id + ' ' + p.label)).toEqual(['A Ivy', 'B ', 'C ']);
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
		const lines = [at('first', 0, 'Verse 1: Theo'), at('second', 3, 'Verse 1: Theo')];
		expect(takeTurnsByVerse(lines, parts).lines.map((l) => l.parts)).toEqual([['B'], ['B']]);
	});

	it('reads section labels with character names, turns and Both', () => {
		// Header shapes as on Genius for a Grease duet (Trevor's example, 2026-12-03); the lines are invented.
		const rows: [string, string][] = [
			['first line of his', 'Verse 1: Danny'],
			['second line of his', 'Verse 1: Danny'],
			['turn one', 'Pre-Chorus: Danny, Sandy & Both'],
			['turn two', 'Pre-Chorus: Danny, Sandy & Both'],
			['turn three', 'Pre-Chorus: Danny, Sandy & Both'],
			['turn four', 'Pre-Chorus: Danny, Sandy & Both'],
			['all together now', 'Pre-Chorus: Danny, Sandy & Both'],
			['the big chorus line', 'Chorus: Danny & Sandy'],
			['her verse line', 'Verse 2: Sandy']
		];
		const lines = rows.map(([text, section], i) => at(text, i * 3.5, section));
		const parts = partsFromLabels(lines);
		expect(parts.map((p) => p.label)).toEqual(['Danny', 'Sandy']);
		const result = takeTurnsByVerse(lines, parts, { everyoneOnChorus: false });
		expect(result.lines.map((l) => l.parts.join('') || 'all')).toEqual(['A', 'A', 'A', 'B', 'A', 'B', 'all', 'AB', 'B']);
		expect(result.lines.map((l) => !!l.unsure)).toEqual([false, false, true, true, true, true, true, false, false]);
		expect(labelTurns('Bridge: Both', parts)).toEqual({ together: [] });
		expect(labelTurns('Verse 3: Kenickie', parts)).toBeNull();
		expect(namesIn('Outro: Danny and Sandy (Both)')).toEqual(['Danny', 'Sandy', 'Both']);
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

	it('picks saved parts, then labels, then turns per singer, and leaves solos to everyone', () => {
		const lines = song.slice(0, 4);
		const saved = setLineParts(takeTurnsByLine(lines, makeParts(2)), 0, ['B']);
		expect(partsFor(lines, saved, 2).lines[0].parts).toEqual(['B']);
		expect(partsFor(lines, null, 1).lines.every((l) => l.parts.length === 0)).toBe(true);
		expect(partsFor(lines, null, 3).parts).toHaveLength(3);
		const labelled = [at('x', 0, 'Verse 1: Danny'), at('y', 3, 'Verse 2: Sandy')];
		expect(partsFor(labelled, null, 1).parts.map((p) => p.label)).toEqual(['Danny', 'Sandy']);
	});

	it('turns timed lyrics into part lines', () => {
		expect(partLines([{ section: 'Chorus', words: [{ text: 'Hi', start: 1, end: 1.5 }, { text: 'there', start: 1.5, end: 2 }] }])).toEqual([
			{ text: 'Hi there', start: 1, end: 2, section: 'Chorus' }
		]);
	});

	it('cycles a line tag and tags lines with the singers on them', () => {
		const parts = takeTurnsByLine(song.slice(0, 3), makeParts(2), { everyoneOnChorus: false });
		expect(nextTag(parts, ['A'])).toEqual(['B']);
		expect(nextTag(parts, ['B'])).toEqual([]);
		expect(nextTag(parts, [])).toEqual(['A']);
		const cast = [['A'], ['B'], ['A']];
		const split = setLineParts(parts, 1, ['A'], 2, ['B']);
		expect(wordSlots(split, cast, 1, 3)).toEqual([[0, 2], [0, 2], [1]]);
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

	it('gives live scoring each singer\'s stretches, and the whole song for solos', () => {
		const timed = [
			{ section: 'Verse', words: [{ text: 'One', start: 1, end: 2 }] },
			{ section: 'Verse', words: [{ text: 'Two', start: 3, end: 4 }] },
			{ section: 'Verse', words: [{ text: 'Three', start: 10, end: 11 }] }
		];
		const ranges = singerRanges(['Ivy', 'Theo'], undefined, timed, null);
		expect(ranges('ivy')).toEqual([[1, 2], [3, 4]]);
		expect(ranges('Theo')).toEqual([[10, 11]]);
		expect(ranges('Someone else')).toBeUndefined();
		expect(singerRanges(['Ivy'], undefined, timed, null)('Ivy')).toBeUndefined();
		expect(singerRanges(['Ivy', 'Theo'], [['B'], ['A']], timed, null)('Ivy')).toEqual([[10, 11]]);
		const who = lineSingers(['Ivy', 'Theo'], undefined, timed, null);
		expect([0, 1, 2].map(who)).toEqual(['Ivy', 'Ivy', 'Theo']);
		expect(lineSingers(['Ivy'], undefined, timed, null)(0)).toBeNull();
	});

	it('takes parts from the singers the lyrics source marks, before any rule', () => {
		const sung = (text: string, start: number, singers?: string[]): PartLine => ({ ...at(text, start), ...(singers ? { singers } : {}) });
		const lines = [
			sung('I got chills', 8, ['John Travolta']),
			sung('You better shape up', 26, ['Olivia Newton-John']),
			sung('A line nobody marked', 30),
			sung("You're the one that I want", 47, ['John Travolta', 'Olivia Newton-John'])
		];
		const parts = partsFromSingers(lines)!;
		expect(parts.source).toBe('lyrics');
		expect(parts.parts).toEqual([{ id: 'A', label: 'John Travolta' }, { id: 'B', label: 'Olivia Newton-John' }]);
		expect(parts.lines.map((l) => l.parts)).toEqual([['A'], ['B'], [], []]);
		expect(parts.lines[2].unsure).toBe(true);
		// One guest or none: the recording's parts still come back, for the Soundstage to name lines.
		expect(partsFor(lines, null, 1)).toEqual(parts);
		// Saved parts still win.
		const saved = setLineParts(parts, 0, ['B']);
		expect(partsFor(lines, saved, 2).lines[0].parts).toEqual(['B']);
		// A solo recording has no parts; names are matched without case.
		expect(partsFromSingers([sung('a', 0, ['Ivy']), sung('b', 4, ['IVY'])])).toBeNull();
		// A singer heard only in shared lines still gets a part, after the others.
		const trio = partsFromSingers([sung('a', 0, ['Ivy']), sung('b', 4, ['Theo']), sung('c', 8, ['Ivy', 'Theo', 'Mara'])])!;
		expect(trio.parts.map((p) => p.label)).toEqual(['Ivy', 'Theo', 'Mara']);
		expect(trio.lines[2].parts).toEqual([]);
		expect(partLines([{ text: 'x', singers: ['Ivy'], words: [{ text: 'x', start: 1, end: 2 }] }])[0].singers).toEqual(['Ivy']);
		expect(parseSongParts({ ...parts, version: 1 })?.source).toBe('lyrics');
	});

	it('says who sings a line, and who sings each word of a split line', () => {
		const parts = takeTurnsByLine(song.slice(0, 3), makeParts(2), { everyoneOnChorus: false });
		const cast = [['A'], ['B']];
		expect(whoSings(parts, cast, 0, 5)).toEqual({ slots: [0], everyone: false });
		expect(whoSings(parts, [['A', 'B'], ['B']], 1, 5)).toEqual({ slots: [0, 1], everyone: true });
		expect(whoSings(setLineParts(parts, 1, ['A'], 1, ['B']), cast, 1, 2)).toEqual({ slots: [0], everyone: false, words: [[0], [1]] });
		expect(whoSings(parts, cast, 9, 1)).toBeNull();
		expect(soloSlot(parts, cast, 0, 5)).toBe(0);
		expect(soloSlot(parts, [['A', 'B'], ['B']], 1, 5)).toBeNull();
		expect(soloSlot(setLineParts(parts, 1, ['A'], 1, ['B']), cast, 1, 2)).toBeNull();
	});
});
