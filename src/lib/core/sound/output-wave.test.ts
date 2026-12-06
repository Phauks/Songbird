import { describe, expect, it } from 'vitest';
import { WAVE_AHEAD, WAVE_PAST, micAmplitude, secondMarks, stemDb, waveColumns, waveMuted, waveWindow } from './output-wave.ts';
import { DEFAULT_MIX } from '../room/queue.ts';
import { parseRawEnvelopes, type RawEnvelopes } from '../stage/look.ts';

const full = { ...DEFAULT_MIX, vocals: 100, backing: 100, drums: 100, bass: 100, guitar: 100, piano: 100, other: 100, master: 100, muted: [] };

describe('envelope values as decibels', () => {
	it('puts the top value at the stem loud level and 0 at silence', () => {
		expect(stemDb(230, -12)).toBeCloseTo(-12);
		expect(stemDb(0, -12)).toBeNull();
		expect(stemDb(115, -12)).toBeCloseTo(-36);
	});

	it('uses 0 dB for files made before loud levels were kept', () => {
		expect(stemDb(230)).toBeCloseTo(0);
	});

	it('never goes below the lowest level the GPU measures', () => {
		// loud -40: the floor is -70, not -88.
		expect(stemDb(1, -40)).toBeGreaterThan(-70);
	});
});

describe('wave window', () => {
	it('moves with the song, now in the middle', () => {
		expect(waveWindow(20, false)).toEqual({ from: 20 - WAVE_PAST, to: 20 + WAVE_AHEAD, now: 20 });
		expect(WAVE_PAST).toBe(WAVE_AHEAD);
	});

	it('stands still with reduced motion and the line moves across', () => {
		const page = WAVE_PAST;
		expect(waveWindow(page + 1, true)).toEqual({ from: page, to: page + WAVE_PAST + WAVE_AHEAD, now: page + 1 });
		expect(waveWindow(2 * page - 0.1, true).from).toBe(page);
		expect(waveWindow(2 * page, true).from).toBe(2 * page);
	});

	it('marks each whole second in the window', () => {
		expect(secondMarks({ from: 1.5, to: 4.2 })).toEqual([2, 3, 4]);
		expect(secondMarks({ from: 2, to: 3 })).toEqual([2, 3]);
	});
});

describe('wave columns', () => {
	const envelopes: RawEnvelopes = {
		version: 1,
		fps: 10,
		stems: { vocals: [230, 230, 0], drums: [230, 230, 230], instrumental: [230, 0, 0] },
		loud: { vocals: -10, drums: -30, instrumental: -30 }
	};

	it('gives one column per frame in the window, empty outside the song', () => {
		const columns = waveColumns(envelopes, { from: -0.2, to: 0.5 }, full);
		expect(columns.map((column) => column.t)).toEqual([-0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4, 0.5]);
		expect(columns[0].layers).toEqual({});
		expect(columns[7].layers).toEqual({});
	});

	it('shares the height by how loud each part really is', () => {
		const [first] = waveColumns(envelopes, { from: 0, to: 0 }, full);
		// Vocals are 20 dB (10 times) louder than drums.
		expect(first.layers.vocals! / first.layers.drums!).toBeCloseTo(10);
		// A stem with no fader is drawn in Other.
		expect(first.layers.other).toBeCloseTo(first.layers.drums!);
	});

	it('follows the faders, mutes and master', () => {
		const [loud] = waveColumns(envelopes, { from: 0, to: 0 }, full);
		const [muted] = waveColumns(envelopes, { from: 0, to: 0 }, { ...full, muted: ['vocals'] });
		expect(muted.layers.vocals).toBeUndefined();
		const total = (column: typeof loud) => Object.values(column.layers).reduce((a, b) => a + b, 0);
		const [half] = waveColumns(envelopes, { from: 0, to: 0 }, { ...full, master: 50 });
		expect(total(half)).toBeLessThan(total(loud));
		const [silent] = waveColumns(envelopes, { from: 0, to: 0 }, { ...full, master: 0 });
		expect(silent.layers).toEqual({});
	});

	it('draws Master muted at its slider level, and says it is muted', () => {
		const mix = { ...full, master: 80, muted: ['master'] };
		expect(waveMuted(mix)).toBe(true);
		expect(waveColumns(envelopes, { from: 0, to: 0 }, mix)).toEqual(waveColumns(envelopes, { from: 0, to: 0 }, { ...full, master: 80 }));
		expect(waveMuted(full)).toBe(false);
	});

	it('never goes past full height and is full with every part loud', () => {
		const [first] = waveColumns(envelopes, { from: 0, to: 0 }, full);
		const total = Object.values(first.layers).reduce((a, b) => a + b, 0);
		expect(total).toBeCloseTo(1);
	});

	it('adds the mics on the outside where their level is known', () => {
		const columns = waveColumns(envelopes, { from: 0, to: 0.2 }, full, (frame) => (frame === 2 ? 0.3 : undefined));
		expect(columns[0].layers.mics).toBeUndefined();
		expect(columns[2].layers.mics).toBeGreaterThan(0);
	});

	it('reads files without loud levels at equal sizes', () => {
		const old = parseRawEnvelopes({ version: 1, fps: 10, stems: { vocals: [230], drums: [230] } })!;
		const [first] = waveColumns(old, { from: 0, to: 0 }, full);
		expect(first.layers.vocals).toBeCloseTo(first.layers.drums!);
	});

	it('keeps loud levels from the file, only for its stems', () => {
		const file = parseRawEnvelopes({ version: 1, fps: 10, stems: { vocals: [1] }, loud: { vocals: -12.5, drums: -3, piano: 'x' } });
		expect(file?.loud).toEqual({ vocals: -12.5 });
	});
});

describe('mic amplitude', () => {
	it('adds the mics and leaves out silence', () => {
		expect(micAmplitude([-20, -20])).toBeCloseTo(0.2);
		expect(micAmplitude([-90])).toBe(0);
		expect(micAmplitude([])).toBe(0);
	});
});
