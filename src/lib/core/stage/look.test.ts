import { describe, expect, it } from 'vitest';
import {
	chooseRenderer,
	DEFAULT_LOOK,
	CALM,
	CalmReaction,
	FlashGuard,
	levelsAt,
	LOOK_ROTATION,
	lookForSong,
	lyricWindow,
	lyricLineScale,
	lyricLineSize,
	lyricsBoxHeight,
	lyricSizeFor,
	lyricTextWidth,
	rowsAt,
	NEAR_SCALE,
	mergeLook,
	palette,
	parseEnvelopes,
	parseLookSettings,
	parseRoman,
	QualityGovernor,
	READING_PRESETS,
	reducedMotion,
	SlowValue,
	upgradeLook,
	wordProgress,
	videoLayout,
	inLongBreak,
	fitSize
} from './look.ts';
import { parseClientMessage } from '../room/protocol.ts';
import { DEFAULT_DISPLAY, emptyRoom, upgradeRoom } from '../room/queue.ts';
import type { TimedLyrics } from '../ports.ts';

describe('look settings', () => {
	it('accepts known values and drops a message with any bad one', () => {
		expect(parseLookSettings({ look: 'visualizer', lines: 3, dim: 40 })).toEqual({ look: 'visualizer', lines: 3, dim: 40 });
		expect(parseLookSettings({ look: 'lava lamp' })).toBeNull();
		expect(parseLookSettings({ lines: 4 })).toBeNull();
		expect(parseLookSettings({ dim: 101 })).toBeNull();
		expect(parseLookSettings({ dim: 12.5 })).toBeNull();
		expect(parseLookSettings({ customSung: 'red' })).toBeNull();
		expect(parseLookSettings({ customSung: '#FFAA00' })).toEqual({ customSung: '#ffaa00' });
		expect(parseLookSettings({ reactTo: { bass: false } })).toEqual({ reactTo: { bass: false } });
		expect(parseLookSettings({ reactTo: { cowbell: true } })).toBeNull();
		expect(parseLookSettings({ reactTo: { bass: 'yes' } })).toBeNull();
		expect(parseLookSettings({ font: 'Lexend' })).toEqual({});
	});

	it('travels in display messages with the older fields', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { videoMode: 'corner', size: 'giant' } }))).toEqual({
			type: 'display',
			display: { videoMode: 'corner', size: 'giant' }
		});
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { highlight: 'underline' } }))).not.toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { videoMode: 'sideways' } }))).toBeNull();
	});

	it('merges stem switches one by one', () => {
		const merged = mergeLook(DEFAULT_LOOK, { reactTo: { vocals: false }, look: 'shader' });
		expect(merged.reactTo).toEqual({ ...DEFAULT_LOOK.reactTo, vocals: false });
		expect(merged.look).toBe('shader');
	});

	it('upgrades a room saved before looks existed, keeping its old display choices', () => {
		const saved = { ...emptyRoom('KMBT') } as Record<string, unknown>;
		saved.display = { font: 'Lexend', size: 'huge', highlight: 'ball', notesLane: false, laneStyle: 'bars', video: true };
		const room = upgradeRoom(saved as never);
		expect(room.display.font).toBe('Lexend');
		expect(room.display.video).toBe(true);
		expect(room.display.look).toBe('glow');
		expect(room.display.videoMode).toBe('full');
		expect(room.display.reactTo).toEqual(DEFAULT_LOOK.reactTo);
	});

	it('keeps valid saved look fields and replaces broken ones', () => {
		const look = upgradeLook({ look: 'shader', lines: 9, reactTo: { drums: false } });
		expect(look.look).toBe('shader');
		expect(look.lines).toBe(DEFAULT_LOOK.lines);
		expect(look.reactTo.drums).toBe(false);
		expect(look.reactTo.bass).toBe(true);
	});

	it('has presets that only use allowed values', () => {
		for (const preset of Object.values(READING_PRESETS)) {
			const { font: _font, size: _size, highlight: _highlight, ...look } = preset as Record<string, unknown>;
			expect(parseLookSettings(look)).not.toBeNull();
			expect(parseClientMessage(JSON.stringify({ type: 'display', display: preset }))).not.toBeNull();
		}
		expect(DEFAULT_DISPLAY.look).toBe('glow');
	});
});

describe('colours and motion', () => {
	it('uses Okabe and Ito colours for colorblind-safe, and differs from the normal look', () => {
		const safe = palette({ ...DEFAULT_LOOK, colors: 'colorblind' });
		expect(safe.laneTarget).toBe('#56b4e9');
		expect(safe.laneVoice).toBe('#e69f00');
		expect(safe.singers?.length).toBeGreaterThanOrEqual(4);
		expect(palette(DEFAULT_LOOK).laneVoice).toBeNull();
		expect(palette({ ...DEFAULT_LOOK, colors: 'contrast' }).ground).toBe('#000000');
		expect(palette({ ...DEFAULT_LOOK, colors: 'custom', customSung: '#123456' }).sung).toBe('#123456');
	});

	it('follows the laptop setting unless the host chose', () => {
		expect(reducedMotion('system', true)).toBe(true);
		expect(reducedMotion('system', false)).toBe(false);
		expect(reducedMotion('full', true)).toBe(false);
		expect(reducedMotion('reduce', false)).toBe(true);
	});
});

describe('renderer choice', () => {
	it('falls back from shaders without WebGL 2, and holds still for reduced motion', () => {
		expect(chooseRenderer('shader', 'shader', false, true)).toBe('shader');
		expect(chooseRenderer('shader', 'shader', false, false)).toBe('visualizer');
		expect(chooseRenderer('shader', 'canvas', false, true)).toBe('visualizer');
		expect(chooseRenderer('visualizer', 'still', false, true)).toBe('still');
		expect(chooseRenderer('glow', 'shader', true, true)).toBe('still');
		expect(chooseRenderer('plain', 'shader', false, true)).toBe('plain');
	});

	it('steps down after slow frames and never on a stall', () => {
		const governor = new QualityGovernor('auto');
		for (let i = 0; i < 200; i++) governor.frame(16);
		expect(governor.tier).toBe('shader');
		governor.frame(5000);
		expect(governor.tier).toBe('shader');
		for (let i = 0; i < 50; i++) governor.frame(50);
		expect(governor.tier).toBe('canvas');
		for (let i = 0; i < 100; i++) governor.frame(50);
		expect(governor.tier).toBe('still');
		governor.reset();
		expect(governor.tier).toBe('shader');
	});

	it('stays put on high and starts below shaders on low', () => {
		const high = new QualityGovernor('high');
		for (let i = 0; i < 300; i++) high.frame(80);
		expect(high.tier).toBe('shader');
		expect(new QualityGovernor('low').tier).toBe('canvas');
	});

	it('rotates looks song by song when asked', () => {
		const settings = { ...DEFAULT_LOOK, cycleLooks: true };
		const seen = new Set(LOOK_ROTATION.map((_, n) => JSON.stringify(lookForSong(settings, n))));
		expect(seen.size).toBe(LOOK_ROTATION.length);
		expect(lookForSong(settings, LOOK_ROTATION.length)).toEqual(lookForSong(settings, 0));
		expect(lookForSong(DEFAULT_LOOK, 3).look).toBe('glow');
	});
});

describe('flash guard', () => {
	/** Counts flashes as WCAG does: pairs of opposing changes of 10% or more. */
	function flashesPerSecond(values: number[], fps: number): number {
		let worst = 0;
		for (let start = 0; start + fps <= values.length; start++) {
			const part = values.slice(start, start + fps);
			let turns = 0;
			let dir = 0;
			let from = part[0];
			for (let i = 1; i < part.length; i++) {
				const d = Math.sign(part[i] - part[i - 1]);
				if (d !== 0 && d !== dir) {
					if (dir !== 0 && Math.abs(part[i - 1] - from) >= 0.1) turns++;
					dir = d;
					from = part[i - 1];
				}
			}
			worst = Math.max(worst, Math.floor(turns / 2));
		}
		return worst;
	}

	it('keeps a 10 Hz strobe to at most three flashes a second', () => {
		const fps = 60;
		const guard = new FlashGuard();
		const out: number[] = [];
		for (let i = 0; i < fps * 4; i++) out.push(guard.next(Math.floor((i / fps) * 20) % 2 ? 1 : 0, i / fps));
		expect(flashesPerSecond(out, fps)).toBeLessThanOrEqual(3);
	});

	it('lets slow changes through untouched', () => {
		const guard = new FlashGuard();
		for (let i = 0; i < 120; i++) {
			const wanted = 0.5 + 0.4 * Math.sin((2 * Math.PI * i) / 120);
			expect(guard.next(wanted, i / 60)).toBe(wanted);
		}
	});
});

describe('calm reactions', () => {
	const fps = 60;
	/** A beat at 120 a minute: every stem jumps to full on the beat and drops straight after. */
	const beat = (i: number) => {
		const on = (i / fps) % 0.5 < 0.1 ? 1 : 0;
		return { bass: on, drums: on, vocals: on, other: on, energy: on };
	};

	it('keeps brightness within one small swing in any second, even on a hard beat', () => {
		const calm = new CalmReaction();
		const out: number[] = [];
		for (let i = 0; i < fps * 10; i++) out.push(calm.next(beat(i), 1 / fps).brightness);
		for (let start = 0; start + fps <= out.length; start++) {
			const second = out.slice(start, start + fps);
			expect(Math.max(...second) - Math.min(...second)).toBeLessThan(0.1);
		}
		expect(Math.min(...out)).toBeGreaterThanOrEqual(CALM.brightnessBase - 1e-9);
		expect(Math.max(...out)).toBeLessThanOrEqual(CALM.brightnessBase + CALM.brightnessRange + 1e-9);
	});

	it('follows the music over about a second instead of on each beat', () => {
		const calm = new CalmReaction();
		const drums: number[] = [];
		for (let i = 0; i < fps * 6; i++) {
			const levels = calm.next(beat(i), 1 / fps).levels;
			if (i >= fps * 4) drums.push(levels.drums);
		}
		// Settled: a steady middle level that barely moves with each beat.
		expect(Math.max(...drums) - Math.min(...drums)).toBeLessThan(0.2);
		expect(Math.min(...drums)).toBeGreaterThan(0.05);
	});

	it('limits how fast a value can change', () => {
		const slow = new SlowValue(0, 0.5);
		expect(slow.next(1, 0.1)).toBeCloseTo(0.05, 5);
		expect(slow.next(1, 0)).toBeCloseTo(0.05, 5);
		for (let i = 0; i < 30; i++) slow.next(1, 0.1);
		expect(slow.value).toBe(1);
	});
});

describe('stem envelopes', () => {
	const env = parseEnvelopes({ version: 1, fps: 10, stems: { bass: [0, 255, 0], drums: [255, 255, 255], vocals: [51] } })!;

	it('reads levels between frames and skips switched-off stems', () => {
		const on = { bass: true, drums: false, vocals: true, other: true };
		const levels = levelsAt(env, 0.05, on);
		expect(levels.bass).toBeCloseTo(0.5, 2);
		expect(levels.drums).toBe(0);
		expect(levels.vocals).toBeCloseTo(0.2, 2);
		expect(levelsAt(env, 99, on).bass).toBe(0);
		expect(levelsAt(null, 1, on).energy).toBe(0);
	});

	it('count guitar and piano as the rest of the band, frame by frame the loudest', () => {
		const env = parseEnvelopes({ version: 1, fps: 10, stems: { other: [10, 200], guitar: [100, 0, 30], piano: [50, 50] } })!;
		expect(env.stems.other).toEqual([100, 200, 30]);
		expect(Object.keys(env.stems)).toEqual(['other']);
		expect(parseEnvelopes({ version: 1, fps: 10, stems: { guitar: [300] } })).toBeNull();
	});

	it('count backing vocals with the lead singer', () => {
		const env = parseEnvelopes({ version: 1, fps: 10, stems: { vocals: [10, 200], backing: [100, 0] } })!;
		expect(env.stems.vocals).toEqual([100, 200]);
		expect(Object.keys(env.stems)).toEqual(['vocals']);
	});

	it('refuses malformed files', () => {
		expect(parseEnvelopes({ version: 2, fps: 10, stems: {} })).toBeNull();
		expect(parseEnvelopes({ version: 1, fps: 0, stems: {} })).toBeNull();
		expect(parseEnvelopes({ version: 1, fps: 10, stems: { bass: [300] } })).toBeNull();
		expect(parseEnvelopes({ version: 1, fps: 10, stems: { kazoo: [1] } })?.stems).toEqual({});
	});
});

describe('lyric window', () => {
	const lyrics: TimedLyrics = {
		source: 'test',
		lines: [
			{ words: [{ text: 'one', start: 1, end: 2 }, { text: 'two', start: 2, end: 3 }] },
			{ words: [{ text: 'three', start: 4, end: 5 }] },
			{ words: [{ text: 'four', start: 6, end: 7 }] }
		]
	};

	it('shows the current line and the next ones', () => {
		const shown = lyricWindow(lyrics, 1.5, 2);
		expect(shown.map((l) => l.index)).toEqual([0, 1]);
		expect(shown[0].current).toBe(true);
		expect(shown[0].words[0].progress).toBeCloseTo(0.5);
		expect(shown[0].words[1].progress).toBe(0);
		expect(lyricWindow(lyrics, 4.5, 3).map((l) => l.index)).toEqual([1, 2]);
		expect(lyricWindow(lyrics, 99, 1).map((l) => l.index)).toEqual([2]);
		expect(lyricWindow(null, 1, 2)).toEqual([]);
	});

	it('keeps the line just sung with Previous, current and next', () => {
		// Line 1 being sung: line 0 above it, line 2 below.
		const shown = lyricWindow(lyrics, 4.5, 'previous');
		expect(shown.map((l) => l.index)).toEqual([0, 1, 2]);
		expect(shown.map((l) => l.current)).toEqual([false, true, false]);
		// The first line has none before it; past the end the last line stays with the one before.
		expect(lyricWindow(lyrics, 0, 'previous').map((l) => l.index)).toEqual([0, 1]);
		expect(lyricWindow(lyrics, 99, 'previous').map((l) => l.index)).toEqual([1, 2]);
	});

	it('lights lines sung together at once, until the last of them ends', () => {
		const duet: TimedLyrics = {
			source: 'test',
			lines: [
				{ words: [{ text: 'one', start: 1, end: 2 }] },
				{ words: [{ text: 'two', start: 3, end: 6 }] },
				{ words: [{ text: 'over', start: 4, end: 8 }], together: true },
				{ words: [{ text: 'after', start: 9, end: 10 }] }
			]
		};
		// Line 1 is over, line 2 still sung: both stay current, and the next line follows them.
		const shown = lyricWindow(duet, 7, 2);
		expect(shown.map((l) => [l.index, l.current, l.together ?? false])).toEqual([
			[1, true, false],
			[2, true, true],
			[3, false, false]
		]);
		expect(lyricWindow(duet, 1.5, 2).map((l) => l.index)).toEqual([0, 1]);
		// After both end, they stay current until the next line starts.
		expect(lyricWindow(duet, 8.5, 2).map((l) => [l.index, l.current])).toEqual([
			[1, true],
			[2, true],
			[3, false]
		]);
		expect(lyricWindow(duet, 9.5, 'previous').map((l) => l.index)).toEqual([2, 3]);
	});

	it('keeps a line that is done current until the next one starts', () => {
		// In the gap after line 0, line 0 stays current and fully lit, line 1 waits below it.
		const shown = lyricWindow(lyrics, 3.5, 'previous');
		expect(shown.map((l) => [l.index, l.current])).toEqual([
			[0, true],
			[1, false]
		]);
		expect(shown[0].words.map((w) => w.progress)).toEqual([1, 1]);
		expect(lyricWindow(lyrics, 3.5, 2).map((l) => l.index)).toEqual([0, 1]);
		// Line 1 is current the moment its first word starts.
		expect(lyricWindow(lyrics, 4, 'previous').map((l) => [l.index, l.current])).toEqual([
			[0, false],
			[1, true],
			[2, false]
		]);
		// Before the first line, it is current; in a break with its timer (no hold), the line to come is.
		expect(lyricWindow(lyrics, 0.5, 1).map((l) => [l.index, l.current])).toEqual([[0, true]]);
		expect(lyricWindow(lyrics, 3.5, 'previous', false, [], false, false).map((l) => [l.index, l.current])).toEqual([
			[0, false],
			[1, true],
			[2, false]
		]);
	});

	it('steps whole words for reduced motion', () => {
		expect(lyricWindow(lyrics, 1.1, 1, true)[0].words[0].progress).toBe(1);
		expect(wordProgress(5, 6, 4, true)).toBe(0);
	});

	it('gives the current place to the cue while one shows', () => {
		// In the break after line 0 the cue is in the middle: line 0 above, line 1 waiting below.
		const shown = lyricWindow(lyrics, 3.5, 'previous', false, [], true);
		expect(shown.map((l) => [l.index, l.current, l.next ?? false])).toEqual([
			[0, false, false],
			[1, false, true]
		]);
		// With current and next lines, the cue and line 1; with one line, the cue alone.
		expect(lyricWindow(lyrics, 3.5, 2, false, [], true).map((l) => [l.index, l.next])).toEqual([[1, true]]);
		expect(lyricWindow(lyrics, 3.5, 3, false, [], true).map((l) => l.index)).toEqual([1, 2]);
		expect(lyricWindow(lyrics, 3.5, 1, false, [], true)).toEqual([]);
		// The intro: nothing above, the first line below.
		expect(lyricWindow(lyrics, 0, 'previous', false, [], true).map((l) => [l.index, l.next])).toEqual([[0, true]]);
	});

	it('keeps one box height for the whole song', () => {
		const short = { source: 'test', lines: [{ words: [{ text: 'la', start: 1, end: 2 }] }, { words: [{ text: 'la', start: 3, end: 4 }] }] };
		const long = { source: 'test', lines: [short.lines[0], { words: Array.from({ length: 30 }, (_, i) => ({ text: 'word' + i, start: 5 + i, end: 5.5 + i })) }, short.lines[1]] };
		const o = { px: 46, count: 'previous' as const, roman: false, sides: false, heads: false };
		const one = lyricsBoxHeight(short.lines, o);
		// Short lines: one current row and a small row above and below, with the gaps and padding.
		expect(one).toBe(Math.ceil(48 + 46 * 1.12 + 2 * 46 * NEAR_SCALE * 1.12 + 2 * 16));
		// A line that wraps makes the whole song's box taller; romanization and fewer lines change it too.
		expect(lyricsBoxHeight(long.lines, o)).toBeGreaterThan(one);
		expect(lyricsBoxHeight(short.lines, { ...o, roman: true })).toBeGreaterThan(one);
		expect(lyricsBoxHeight(short.lines, { ...o, count: 1 })).toBeLessThan(one);
		expect(lyricsBoxHeight([], o)).toBe(0);
	});

	it('adds romanization when it still matches the line', () => {
		const roman = [{ line: 'one two', words: ['wan', 'tu'] }, { line: 'changed', text: 'x' }, { line: 'four', text: 'fo' }];
		const shown = lyricWindow(lyrics, 0, 3, false, roman);
		expect(shown[0].words.map((w) => w.roman)).toEqual(['wan', 'tu']);
		expect(shown[1].roman).toBeUndefined();
		expect(shown[2].roman).toBe('fo');
	});

	it('reads roman.json from the processor and drops what it cannot use', () => {
		const lines = [{ line: '夜の 港', words: ['yoru no', 'minato'] }, null, { line: 'x', words: [3] }, { line: 'y', text: 'why' }];
		expect(parseRoman({ version: 1, tag: 'roman-1', japaneseDictionary: true, lines })).toEqual([lines[0], null, null, lines[3]]);
		expect(parseRoman({ version: 2, lines: [] })).toEqual([]);
		expect(parseRoman('nope')).toEqual([]);
	});
});

describe('video and breaks', () => {
	it('puts the video where the host chose, only when there is one', () => {
		expect(videoLayout({ video: true, videoMode: 'corner' }, true)).toBe('corner');
		expect(videoLayout({ video: true, videoMode: 'full' }, false)).toBe('none');
		expect(videoLayout({ video: false, videoMode: 'full' }, true)).toBe('none');
		expect(videoLayout({ video: true, videoMode: 'skip' }, true)).toBe('none');
	});

	it('finds long gaps between sung lines', () => {
		const lyrics: TimedLyrics = {
			source: 'test',
			lines: [{ words: [{ text: 'a', start: 1, end: 2 }] }, { words: [{ text: 'b', start: 20, end: 21 }] }]
		};
		expect(inLongBreak(lyrics, 0.5)).toBe(false);
		expect(inLongBreak(lyrics, 1.5)).toBe(false);
		expect(inLongBreak(lyrics, 5)).toBe(true);
		expect(inLongBreak(lyrics, 16)).toBe(false);
		expect(inLongBreak(null, 5)).toBe(false);
	});
});

describe('fitting long lines', () => {
	const words = (letters: number) => Array.from({ length: Math.ceil(letters / 5) }, () => 'word');

	it('keeps short lines at the chosen size and shrinks long ones', () => {
		expect(fitSize(96, words(20))).toBe(96);
		expect(fitSize(96, words(60))).toBeLessThan(96);
		expect(fitSize(96, words(500))).toBe(28);
	});

	it('counts rows word by word, as a word that does not fit moves down whole', () => {
		// At 58 px a row holds about 32 letters. Three 17-letter words are 53 letters with their
		// spaces, under two rows' worth, but only one fits on a row: three rows.
		const three = ['uncharacteristic', 'uncharacteristic', 'uncharacteristic'].map((word) => word + 's');
		expect(rowsAt(three, 58)).toBe(3);
		expect(rowsAt(['a', 'b', 'c'], 58)).toBe(1);
		const size = fitSize(58, three);
		expect(size).toBeLessThan(58);
		expect(rowsAt(three, size)).toBe(2);
		// Full-width characters are about twice as wide and break anywhere.
		expect(rowsAt(['夜の港で名前を呼んで光が揺れる空に歌う君と'], 58)).toBe(2);
	});

	it('gives a line one size and one set of rows, current or not', () => {
		// A long line is fitted once, to two rows; around the current line it is the same rows drawn smaller.
		expect(lyricLineSize(58, words(20), 1, false)).toBe(58);
		expect(lyricLineSize(58, words(90), 1, false)).toBe(fitSize(58, words(90), 1020, 2));
		expect(lyricLineScale(true, 1)).toBe(1);
		expect(lyricLineScale(false, 1)).toBe(NEAR_SCALE);
		// Lines sung together are smaller when current, and the same size as other lines when not.
		expect(lyricLineSize(50, words(10), 2, false)).toBe(40);
		expect(lyricLineSize(50, words(10), 2, false) * lyricLineScale(false, 2)).toBeCloseTo(50 * NEAR_SCALE);
	});

	it('fits lines to the width the stage really has', () => {
		// An upright stage is narrower: the same line is fitted smaller there, still to two rows.
		const line = words(70);
		const narrow = lyricTextWidth(820);
		expect(lyricTextWidth(0)).toBe(1020);
		expect(narrow).toBe(764);
		const size = lyricLineSize(58, line, 1, false, narrow);
		expect(size).toBeLessThan(lyricLineSize(58, line, 1, false));
		expect(rowsAt(line, size, narrow)).toBe(2);
		const o = { px: 58, count: 2 as const, roman: false, sides: false, heads: false };
		const lines = [{ words: line.map((text, w) => ({ text, start: w, end: w + 0.5 })) }];
		expect(lyricsBoxHeight(lines, { ...o, width: narrow })).toBeLessThan(lyricsBoxHeight(lines, o));
	});

	it('picks a smaller size for a song whose box would not fit the room', () => {
		const long = Array.from({ length: 4 }, (_, i) => ({ words: Array.from({ length: 9 }, (_, w) => ({ text: 'words', start: i * 10 + w, end: i * 10 + w + 0.5 })) }));
		const o = { px: 96, count: 'previous' as const, roman: false, sides: false, heads: false };
		expect(lyricSizeFor(long, o, 2000)).toBe(96);
		const fitted = lyricSizeFor(long, o, 390);
		expect(fitted).toBeLessThan(96);
		expect(lyricsBoxHeight(long, { ...o, px: fitted })).toBeLessThanOrEqual(390);
		expect(lyricSizeFor(long, o, 0)).toBe(96);
	});
});
