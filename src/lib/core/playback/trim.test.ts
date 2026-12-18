import { describe, expect, it } from 'vitest';
import {
	DEFAULT_TRIM,
	crossfadeFor,
	cut,
	cutByEnd,
	endAt,
	endEarly,
	keepPlaying,
	fullPlan,
	gapAt,
	gapsOf,
	landingBefore,
	linesFromLyrics,
	planEnd,
	planPlayback,
	playedLength,
	playedTimeAt,
	rangesFor,
	seekIn,
	skip,
	songTimeAt,
	skipOffer,
	breakAt,
	heldLines,
	BREAK_GAP,
	parseBeats,
	songMapOf,
	lineKey,
	sameLine,
	repeatsOf,
	repeatsToDrop,
	repeatCuts,
	type SungLine,
	type SongMap
} from './trim.ts';

// A made-up song at 120 beats a minute in 4/4: a beat every 0.5 s, a bar every 2 s.
const beats = Array.from({ length: 200 }, (_, i) => i * 0.5);
const downbeats = beats.filter((_, i) => i % 4 === 0);
const song: SongMap = {
	duration: 100,
	beats,
	downbeats,
	lines: [
		{ from: 24, to: 30 },
		{ from: 31, to: 37 },
		{ from: 60, to: 66 },
		{ from: 66.5, to: 72 }
	]
};
const noBeats: SongMap = { ...song, beats: [], downbeats: [] };

describe('finding gaps', () => {
	it('finds the intro, a long break and the ending', () => {
		expect(gapsOf(song, 15)).toEqual([
			{ kind: 'intro', from: 0, to: 24, next: 0 },
			{ kind: 'break', from: 37, to: 60, next: 2 },
			{ kind: 'outro', from: 72, to: 100, next: null }
		]);
	});

	it('ignores short pauses between lines', () => {
		expect(gapsOf(song, 4).map((g) => g.kind)).toEqual(['intro', 'break', 'outro']);
		expect(gapsOf({ ...song, lines: [] }, 4)).toEqual([]);
	});

	it('finds no break under a long line that short lines in a duet sing over', () => {
		const duet: SongMap = { ...song, lines: [{ from: 24, to: 70 }, { from: 25, to: 27 }, { from: 50, to: 52 }, { from: 80, to: 84 }] };
		expect(gapsOf(duet, 8)).toEqual([
			{ kind: 'intro', from: 0, to: 24, next: 0 },
			{ kind: 'break', from: 70, to: 80, next: 3 },
			{ kind: 'outro', from: 84, to: 100, next: null }
		]);
	});

	it('says how long is left in a gap', () => {
		expect(gapAt(song, 50, 4)).toMatchObject({ kind: 'break', remaining: 10, next: 2 });
		expect(gapAt(song, 26, 4)).toBeNull();
	});
});

describe('where cuts land', () => {
	it('lands 2 bars before the line', () => {
		expect(landingBefore(song, 0)).toBe(20);
		expect(landingBefore(song, 2)).toBe(56);
	});

	it('counts a pickup line from the bar it starts in', () => {
		const pickup = { ...song, lines: [{ from: 61, to: 66 }] };
		expect(landingBefore(pickup, 0)).toBe(56);
	});

	it('never lands before the previous line ends', () => {
		const close = { ...song, lines: [{ from: 24, to: 30 }, { from: 33, to: 36 }] };
		expect(landingBefore(close, 1)).toBe(30);
	});

	it('keeps 4 seconds without bar lines', () => {
		expect(landingBefore(noBeats, 0)).toBe(20);
	});
});

describe('the play plan', () => {
	it('crossfades over one beat, or a plain fade without beats', () => {
		expect(crossfadeFor(song)).toBe(0.5);
		expect(crossfadeFor(noBeats)).toBe(1.5);
	});

	it('plays everything with every trim off', () => {
		const off = { ...DEFAULT_TRIM, outroFade: false };
		expect(planPlayback(song, off)).toEqual(fullPlan(song));
	});

	it('with buttons only, just fades the long ending 2 bars after the last line', () => {
		const plan = planPlayback(song, DEFAULT_TRIM);
		expect(plan.segments).toEqual([{ from: 0, to: 78 }]);
		expect(plan.fadeOut).toBe(2);
	});

	it('skips the intro and trims the break automatically when asked', () => {
		const plan = planPlayback(song, { ...DEFAULT_TRIM, intro: 'auto', breaks: 'auto' });
		expect(plan.segments).toEqual([
			{ from: 20, to: 38 },
			{ from: 56, to: 78 }
		]);
		expect(playedLength(plan)).toBeCloseTo(39.5);
		expect(planEnd(plan)).toBe(78);
		expect(rangesFor(plan)).toEqual(plan.segments);
	});

	it('maps played time to original song time and back', () => {
		const plan = planPlayback(song, { ...DEFAULT_TRIM, intro: 'auto', breaks: 'auto' });
		expect(songTimeAt(plan, 0)).toBe(20);
		expect(songTimeAt(plan, 17.7)).toBeCloseTo(37.7);
		expect(songTimeAt(plan, 17.75)).toBeCloseTo(56.25);
		expect(songTimeAt(plan, 1000)).toBe(78);
		expect(playedTimeAt(plan, 20)).toBe(0);
		expect(playedTimeAt(plan, 56.25)).toBeCloseTo(17.75);
		expect(playedTimeAt(plan, 45)).toBeNull();
	});

	it('drops pieces shorter than the crossfade', () => {
		const plan = cut(fullPlan(song), { from: 0.3, to: 50 });
		expect(plan.segments).toEqual([{ from: 50, to: 100 }]);
	});
});

describe('live presses', () => {
	it('Skip intro leaves on the next bar line and lands 2 bars before singing', () => {
		const result = skip(song, fullPlan(song), 10, DEFAULT_TRIM);
		expect(result?.kind).toBe('intro');
		expect(result?.plan.segments).toEqual([
			{ from: 0, to: 12 },
			{ from: 20, to: 100 }
		]);
	});

	it('Skip break works the same way in a break', () => {
		const result = skip(song, fullPlan(song), 40, DEFAULT_TRIM);
		expect(result?.kind).toBe('break');
		expect(result?.plan.segments).toEqual([
			{ from: 0, to: 42 },
			{ from: 56, to: 100 }
		]);
	});

	it('does nothing while singing, in the ending, or when too little is left', () => {
		expect(skip(song, fullPlan(song), 26, DEFAULT_TRIM)).toBeNull();
		expect(skip(song, fullPlan(song), 80, DEFAULT_TRIM)).toBeNull();
		expect(skip(song, fullPlan(song), 18, DEFAULT_TRIM)).toBeNull();
	});

	it('End after this line fades out on the bar after the line', () => {
		const plan = endEarly(song, fullPlan(song), 32, 'after-line');
		expect(plan.segments).toEqual([{ from: 0, to: 40 }]);
		expect(plan.fadeOut).toBe(2);
	});

	it('Fade out now fades out at once', () => {
		expect(planEnd(endEarly(song, fullPlan(song), 32, 'now'))).toBeCloseTo(34.25);
		expect(planEnd(endEarly(song, fullPlan(song), 90, 'after-line'))).toBeCloseTo(92.25);
	});

	it('Keep playing puts back every piece an early ending cut, and the fade it had', () => {
		// Two pieces with a cut between them, and a faded ending.
		const plan = { segments: [{ from: 0, to: 40 }, { from: 58, to: 96 }], fade: 0.5, fadeOut: 3 };
		const early = endAt(plan, 30, 2);
		expect(early.segments).toEqual([{ from: 0, to: 30 }]);
		const tail = cutByEnd(plan, 30);
		expect(tail).toEqual(plan.segments);
		expect(keepPlaying(early, tail, plan.fadeOut)).toEqual(plan);
		// An ending inside the last piece, on a plan with no fade.
		const whole = fullPlan(song);
		const late = endAt(whole, 70);
		expect(keepPlaying(late, cutByEnd(whole, 70))).toEqual(whole);
		// An ending at the joint of two pieces: the later piece comes back as its own piece.
		const joint = endAt(plan, 40, 2);
		expect(keepPlaying(joint, cutByEnd(plan, 40), 3)).toEqual(plan);
		// Nothing was cut: only the fade goes.
		expect(keepPlaying(early, [])).toEqual({ segments: [{ from: 0, to: 30 }], fade: 0.5 });
	});
});

describe('lines from lyrics', () => {
	it('turns lyric timings into lines', () => {
		const lines = linesFromLyrics([
			{ words: [{ start: 5, end: 5.5 }, { start: 5.6, end: 6 }] },
			{ words: [] },
			{ words: [{ start: 1, end: 2 }] }
		]);
		expect(lines).toEqual([
			{ from: 1, to: 2 },
			{ from: 5, to: 6 }
		]);
	});
});

describe('every audio step can be configured or turned off', () => {
	it('a hard cut has no crossfade; a set crossfade is used as given', () => {
		expect(fullPlan(song, { ...DEFAULT_TRIM, crossfade: 'off' }).fade).toBe(0);
		expect(fullPlan(song, { ...DEFAULT_TRIM, crossfade: 1 }).fade).toBe(1);
		const plan = planPlayback(song, { ...DEFAULT_TRIM, intro: 'auto', breaks: 'auto', crossfade: 'off' });
		expect(playedLength(plan)).toBeCloseTo(40);
	});

	it('cuts ignore bar lines when snapping is off', () => {
		const result = skip(song, fullPlan(song), 9.1, { ...DEFAULT_TRIM, snapToBars: false });
		expect(result?.plan.segments[0]).toEqual({ from: 0, to: 9.35 });
		expect(result?.plan.segments[1].from).toBe(20);
	});

	it('the lead-in can be longer, shorter or none', () => {
		expect(landingBefore(song, 0, 4)).toBe(16);
		expect(landingBefore(song, 0, 0)).toBe(24);
		expect(landingBefore(noBeats, 0, 1)).toBe(22);
		const plan = planPlayback(song, { ...DEFAULT_TRIM, intro: 'auto', leadInBars: 1 });
		expect(plan.segments[0].from).toBe(22);
	});

	it('fades take the chosen length, and 0 stops at once', () => {
		expect(endEarly(song, fullPlan(song), 32, 'now', { ...DEFAULT_TRIM, fadeOut: 0 }).segments).toEqual([{ from: 0, to: 32.25 }]);
		expect(planPlayback(song, { ...DEFAULT_TRIM, fadeOut: 4 }).fadeOut).toBe(4);
	});
});

describe('what the screens show', () => {
	it('offers Skip intro with the seconds it saves, and nothing while singing', () => {
		expect(skipOffer(song, DEFAULT_TRIM, 10)).toEqual({ kind: 'intro', seconds: 8 });
		expect(skipOffer(song, DEFAULT_TRIM, 40)).toEqual({ kind: 'break', seconds: 14 });
		expect(skipOffer(song, DEFAULT_TRIM, 26)).toBeNull();
		expect(skipOffer(song, DEFAULT_TRIM, 18)).toBeNull();
		expect(skipOffer(song, { ...DEFAULT_TRIM, intro: 'off' }, 10)).toBeNull();
	});

	it('shows the break with time left and the next line', () => {
		// The break runs from 37 to 60; its line goes 2 s before the singing, with its bar full.
		expect(breakAt(song, 47.5)).toEqual({ kind: 'break', remaining: 12.5, progress: 0.5, next: 2, shows: true });
		expect(breakAt(song, 58)).toMatchObject({ remaining: 2, progress: 1, shows: true });
		expect(breakAt(song, 59)).toMatchObject({ remaining: 1, progress: 1, shows: false });
		expect(breakAt(song, 30.5)).toBeNull();
		expect(breakAt(song, 80)).toBeNull();
	});

	it('a pause between phrases is not a break', () => {
		// "Deathloop: Déjà Vu": lines end 4 to 6 s before the next starts, all through the verses.
		const slow: SongMap = { duration: 100, beats: [], downbeats: [], lines: [{ from: 10, to: 13 }, { from: 19, to: 22 }, { from: 22 + BREAK_GAP, to: 40 }] };
		expect(breakAt(slow, 15)).toBeNull();
		expect(breakAt(slow, 24)).toMatchObject({ kind: 'break', next: 2 });
		expect(breakAt(slow, 5)).toMatchObject({ kind: 'intro', next: 0 });
	});
});

describe('lines run on while the singing does', () => {
	const lines = [
		{ from: 10, to: 12, text: 'This is deathloop' },
		{ from: 22, to: 24 }
	];

	it('a held last word carries the line to where the singing stops', () => {
		// The last word is placed until 12, but the note is held until 15.5 and echoed until 17.
		const notes = [{ start: 11.5, end: 15.5 }, { start: 16, end: 17 }];
		expect(heldLines(lines, notes)).toEqual([{ from: 10, to: 17, text: 'This is deathloop' }, { from: 22, to: 24 }]);
	});

	it('singing that starts later, and short blips, leave the line as it is', () => {
		expect(heldLines(lines, [{ start: 14, end: 16 }])).toEqual(lines);
		expect(heldLines(lines, [{ start: 12.1, end: 12.3 }])).toEqual(lines);
		expect(heldLines(lines, [])).toEqual(lines);
	});

	it('a line never runs into the next one', () => {
		expect(heldLines(lines, [{ start: 11, end: 23 }])[0].to).toBe(22);
		expect(heldLines(lines, [{ start: 12.5, end: 13 }, { start: 22.5, end: 30 }])[0].to).toBe(13);
	});

	it('turns a gap that looked like a break into singing', () => {
		const map = (sung: SongMap['lines']): SongMap => ({ duration: 100, beats: [], downbeats: [], lines: sung });
		expect(breakAt(map(lines), 13)).toMatchObject({ kind: 'break' });
		expect(breakAt(map(heldLines(lines, [{ start: 11.5, end: 15.5 }])), 13)).toBeNull();
	});
});

describe('beats from the beat tracker', () => {
	it('reads beats.json, sorted and to the millisecond', () => {
		const read = parseBeats({ version: 1, beats_tag: 'beat-this-1.1.0-final0', beats: [1.0000004, 0.5, 1.5], downbeats: [0.5] });
		expect(read).toEqual({ beats: [0.5, 1, 1.5], downbeats: [0.5] });
		expect(parseBeats({ beats: [0.5, -1] })).toBeNull();
		expect(parseBeats({ beats: 'no' })).toBeNull();
		expect(parseBeats(null)).toBeNull();
		expect(parseBeats({ beats: [0.5, 1, 1.5] })).toEqual({ beats: [0.5, 1, 1.5], downbeats: [] });
	});

	it('joins lines and beats into a map, dropping times past the end', () => {
		const lines = [{ from: 20, to: 30 }];
		const map = songMapOf(10, lines, { beats: [0, 0.5, 1, 11], downbeats: [0, 2, 12] });
		expect(map).toEqual({ duration: 10, lines, beats: [0, 0.5, 1], downbeats: [0, 2] });
	});

	it('leaves out too few beats or bars, so cuts use plain times', () => {
		const lines = [{ from: 20, to: 30 }];
		expect(songMapOf(100, lines, { beats: [0, 0.5], downbeats: [0] })).toEqual({ duration: 100, lines, beats: [], downbeats: [] });
		expect(songMapOf(100, lines, null)).toEqual({ duration: 100, lines, beats: [], downbeats: [] });
	});

	it('a tracked song lands a skipped intro on a bar line 2 bars before singing, off the bar without beats', () => {
		// 120 beats a minute, bars every 2 s, but the song starts 0.3 s in, as recordings do.
		const tracked = Array.from({ length: 120 }, (_, i) => 0.3 + i * 0.5);
		const map = songMapOf(60, [{ from: 25, to: 30 }], { beats: tracked, downbeats: tracked.filter((_, i) => i % 4 === 0) });
		expect(landingBefore(map, 0)).toBeCloseTo(20.3, 6);
		const plain = songMapOf(60, [{ from: 25, to: 30 }], null);
		expect(landingBefore(plain, 0)).toBeCloseTo(21, 6);
		expect(crossfadeFor(map)).toBeCloseTo(0.5, 6);
	});
});

describe('dropping repeated choruses in a Shorter song', () => {
	// Verse 1, chorus, verse 2, chorus, bridge, chorus, chorus. 120 beats a minute, bars every 2 s.
	// Each line is two bars long and starts on a bar line, with two bars' rest between sections.
	const verse1 = ['I walked along the river', 'the morning light was gold'];
	const verse2 = ['I found a note in winter', 'the paper worn and old'];
	const chorus = ['Sing it out, sing it loud', 'Let the whole wide world hear', 'Sing it out, sing it proud', 'Til the morning is near'];
	const bridge = ['And when the night is over', 'we will walk on home'];
	const sections = [verse1, chorus, verse2, chorus, bridge, chorus, chorus];
	const sung: SungLine[] = [];
	let t = 8;
	for (const section of sections) {
		for (const text of section) {
			sung.push({ from: t, to: t + 3.8, text });
			t += 4;
		}
		t += 4; // two bars between sections
	}
	const bars = Array.from({ length: 60 }, (_, i) => i * 2);
	const map: SongMap = { duration: t + 8, lines: sung, beats: Array.from({ length: 240 }, (_, i) => i * 0.5), downbeats: bars };

	it('simplifies lines and matches near-equal ones', () => {
		expect(lineKey('Sing it out, SING it loud!')).toBe('sing it out sing it loud');
		expect(lineKey('Ça va, ça va')).toBe('ça va ça va');
		expect(sameLine('i will always love you', 'and i will always love you')).toBe(true);
		expect(sameLine('sing it out sing it loud', 'sing it out sing it proud')).toBe(true);
		expect(sameLine('sing it out sing it loud', 'let the whole wide world hear')).toBe(false);
		expect(sameLine('', '')).toBe(false);
	});

	it('finds each chorus after the first as a repeat of it', () => {
		const repeats = repeatsOf(sung);
		expect(repeats).toEqual([
			{ first: 8, last: 11, of: 2 },
			{ first: 14, last: 17, of: 2 },
			{ first: 18, last: 21, of: 2 }
		]);
	});

	it('keeps the first and last chorus and drops the ones between', () => {
		expect(repeatsToDrop(sung)).toEqual([
			{ first: 8, last: 11, of: 2 },
			{ first: 14, last: 17, of: 2 }
		]);
	});

	it('cuts from 2 bars before a dropped chorus to 2 bars before what follows it, on bar lines', () => {
		const cuts = repeatCuts(map, 2);
		expect(cuts).toHaveLength(2);
		for (const c of cuts) {
			expect(bars).toContain(c.from);
			expect(bars).toContain(c.to);
		}
		// The second chorus starts at 52 s; the bridge after it at 72 s.
		expect(cuts[0]).toEqual({ from: 48, to: 68 });
		// No line is cut short: every kept line is wholly inside or outside each cut.
		for (const c of cuts) for (const l of sung) expect(l.to <= c.from || l.from >= c.to || (l.from >= c.from && l.to <= c.to)).toBe(true);
	});

	it('uses fewer bars of lead-in where a line ends too close, and plain seconds without bars', () => {
		const tight = sung.map((l, i) => (i === 7 ? { ...l, to: l.to + 3 } : l)); // verse 2 runs on to 50.8 s
		const cuts = repeatCuts({ ...map, lines: tight }, 2);
		expect(cuts[0]).toEqual({ from: 52, to: 72 });
		const plain = repeatCuts({ ...map, downbeats: [] }, 2);
		expect(plain[0].from).toBeCloseTo(48, 6);
		expect(plain[0].to).toBeCloseTo(68, 6);
	});

	it('a song with only two choruses, or no words, drops nothing', () => {
		expect(repeatsToDrop(sung.slice(0, 12))).toEqual([]);
		expect(repeatsToDrop(sung.map(({ from, to }) => ({ from, to })))).toEqual([]);
	});

	it('only Shorter and "Up to" lengths drop repeats, and the switch turns it off', () => {
		const full = planPlayback(map, DEFAULT_TRIM, 'full');
		const shorter = planPlayback(map, DEFAULT_TRIM, 'shorter');
		const kept = planPlayback(map, { ...DEFAULT_TRIM, dropRepeats: false }, 'shorter');
		expect(playedLength(full)).toBeGreaterThanOrEqual(playedLength(kept));
		expect(playedLength(kept) - playedLength(shorter)).toBeGreaterThan(20);
		// The dropped choruses are not played; the first and last are.
		expect(playedTimeAt(shorter, 53)).toBeNull();
		expect(playedTimeAt(shorter, 22)).not.toBeNull();
		expect(playedTimeAt(shorter, sung[20].from)).not.toBeNull();
	});
});

describe('the host seek bar', () => {
	const plan = { segments: [{ from: 20, to: 60 }, { from: 80, to: 150 }], fade: 0 };

	it('keeps the plan for a point it plays', () => {
		expect(seekIn(plan, 30, 200)).toEqual({ plan, played: 10 });
		expect(seekIn(plan, 90, 200)).toEqual({ plan, played: 50 });
	});

	it('puts back a skipped intro, a skipped break or an early ending', () => {
		expect(seekIn(plan, 5, 200)).toEqual({ plan: { segments: [{ from: 0, to: 60 }, { from: 80, to: 150 }], fade: 0 }, played: 5 });
		expect(seekIn(plan, 70, 200)).toEqual({ plan: { segments: [{ from: 20, to: 150 }], fade: 0 }, played: 50 });
		const ended = { ...plan, fadeOut: 2 };
		expect(seekIn(ended, 170, 200)).toEqual({ plan: { segments: [{ from: 20, to: 60 }, { from: 80, to: 200 }], fade: 0 }, played: 130 });
	});
});
