import { describe, expect, it } from 'vitest';
import { WAVE_AHEAD, WAVE_PAST, heardSeconds, micAmplitude, secondMarks, songAt, stemDb, waveColumns, waveMuted, waveRows, waveWindow, parseWaveLook } from './output-wave.ts';
import { LANE_VIEW } from '../singing/lane.ts';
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
	it('moves with the song, with the notes lane window', () => {
		expect(waveWindow(20, false)).toEqual({ from: 20 - WAVE_PAST, to: 20 + WAVE_AHEAD, now: 20 });
		expect({ before: WAVE_PAST, after: WAVE_AHEAD }).toEqual(LANE_VIEW);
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
		// A part lifted past 100 adds more, and the wave never runs past the top.
		const [lifted] = waveColumns(envelopes, { from: 0, to: 0 }, { ...full, drums: 150, master: 50 });
		expect(total(lifted)).toBeGreaterThan(total(half));
		const [top] = waveColumns(envelopes, { from: 0, to: 0 }, { ...full, drums: 150, master: 150 });
		expect(total(top)).toBeLessThanOrEqual(1 + 1e-9);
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
		const columns = waveColumns(envelopes, { from: 0, to: 0.2 }, full, undefined, (column) => (column === 2 ? 0.3 : undefined));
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

describe('wave rows', () => {
	const envelopes: RawEnvelopes = {
		version: 1,
		fps: 10,
		stems: { vocals: [230, 115, 0], drums: [230, 230, 230], instrumental: [230, 0, 0] },
		loud: { vocals: -10, drums: -30, instrumental: -30 }
	};
	const window = { from: 0, to: 0.2, now: 0.1 };

	it('gives a row for each part the song has, in the faders order, a stem with no fader in Other', () => {
		const rows = waveRows(envelopes, window, full);
		expect(rows.map((row) => row.layer)).toEqual(['vocals', 'drums', 'other']);
		expect(rows[0].points.map((point) => point.t)).toEqual([0, 0.1, 0.2]);
	});

	it('puts each part on its own scale, quiet parts as tall as loud ones', () => {
		const [vocals, drums] = waveRows(envelopes, { from: 0, to: 0, now: 0 }, full);
		// Each frame is read at its middle: the first column is half way into frame 0.
		expect(drums.points[0].own).toBeCloseTo(1);
		expect(vocals.points[0].own).toBeGreaterThan(0.9);
		// Half way from 230 to 115 is a quarter of the range below the loud level.
		const [lower] = waveRows(envelopes, { from: 0.1, to: 0.1, now: 0.1 }, full);
		expect(lower.points[0].own).toBeCloseTo(0.75);
	});

	it('shows the part itself and what plays of it after its fader and Master', () => {
		const at = { from: 0, to: 0, now: 0 };
		const [vocals] = waveRows(envelopes, at, { ...full, vocals: 20 });
		expect(vocals.points[0].own).toBeCloseTo(1);
		// 20 is 14 dB down, of the 48 dB shown.
		expect(vocals.points[0].plays).toBeCloseTo(1 - 20 * Math.log10(5) / 48, 2);
		const [muted] = waveRows(envelopes, at, { ...full, muted: ['vocals'] });
		expect(muted.points[0]).toMatchObject({ own: expect.closeTo(1), plays: 0 });
		const [master] = waveRows(envelopes, at, { ...full, master: 50 });
		expect(master.points[0].plays).toBeCloseTo(1 - 20 * Math.log10(2) / 48, 2);
		const [masterMuted] = waveRows(envelopes, at, { ...full, muted: ['master'] });
		expect(masterMuted.points[0].plays).toBeCloseTo(1);
	});

	it('is empty outside the song', () => {
		const [vocals] = waveRows(envelopes, { from: -0.1, to: -0.1, now: -0.1 }, full);
		expect(vocals.points[0]).toEqual({ t: -0.1, own: 0, plays: 0 });
	});

	it('adds the mics last, only up to now', () => {
		const rows = waveRows(envelopes, window, full, undefined, (column) => (column === 0 ? 10 ** (-10 / 20) : undefined));
		const mics = rows[rows.length - 1];
		expect(mics.layer).toBe('mics');
		expect(mics.points.map((point) => point.t)).toEqual([0, 0.1]);
		expect(mics.points[0].plays).toBeCloseTo(1);
		expect(mics.points[1].plays).toBe(0);
		expect(waveRows(envelopes, window, full).some((row) => row.layer === 'mics')).toBe(false);
	});
});

describe('wave look', () => {
	it('opens with a row for each part and keeps a saved pick', () => {
		expect(parseWaveLook(null)).toBe('parts');
		expect(parseWaveLook('together')).toBe('together');
		expect(parseWaveLook('parts')).toBe('parts');
		expect(parseWaveLook('mirror')).toBe('parts');
	});
});

describe('wave timing', () => {
	const playback = { startedAt: 10_000, pausedAt: null };

	it('follows what the Soundstage speakers play, not the room clock', () => {
		expect(heardSeconds(playback, 15_000, 0)).toBeCloseTo(5);
		// The Soundstage's speakers play 0.2 s after the room's clock, so now is 0.2 s earlier.
		expect(heardSeconds(playback, 15_000, 0.2)).toBeCloseTo(4.8);
	});

	it('stops at a pause, once the speakers reach it', () => {
		const paused = { startedAt: 10_000, pausedAt: 14_000 };
		expect(heardSeconds(paused, 20_000, 0.2)).toBeCloseTo(4);
		expect(heardSeconds(paused, 14_100, 0.2)).toBeCloseTo(3.9);
	});

	it('maps real seconds to song seconds through the tempo', () => {
		expect(songAt({ rate: 0.5 }, 4)).toBeCloseTo(2);
		expect(songAt({}, 4)).toBeCloseTo(4);
		expect(songAt({}, -1)).toBeNull();
	});

	it('leaves out what the trim plan skips, and ends with the plan', () => {
		const plan = { segments: [{ from: 0, to: 10 }, { from: 30, to: 40 }], fade: 0 };
		expect(songAt({ plan }, 5)).toBeCloseTo(5);
		expect(songAt({ plan }, 12)).toBeCloseTo(32);
		expect(songAt({ plan }, 25)).toBeNull();
	});

	it('moves at the speed the song is heard: half tempo shows half as much song', () => {
		const envelopes: RawEnvelopes = { version: 1, fps: 10, stems: { vocals: [0, 0, 0, 0, 230, 230, 230, 230, 230, 230] } };
		// Song second 0.4 is where the sound starts; at half tempo it plays at real second 0.8.
		const columns = waveColumns(envelopes, { from: 0, to: 1 }, full, (real) => songAt({ rate: 0.5 }, real));
		const first = columns.find((column) => column.layers.vocals);
		expect(first?.t).toBeCloseTo(0.8);
	});

	it('puts each envelope value at the middle of its frame', () => {
		const envelopes: RawEnvelopes = { version: 1, fps: 10, stems: { vocals: [0, 230, 230] } };
		// Frame 1 covers 0.1 to 0.2 s: its middle (0.15 s) is full, 0.1 s is halfway up from silence.
		const at = (t: number) => waveColumns(envelopes, { from: 0, to: 0 }, full, () => t)[0].layers.vocals ?? 0;
		expect(at(0.15)).toBeCloseTo(1);
		expect(at(0.1)).toBeGreaterThan(0);
		expect(at(0.1)).toBeLessThan(at(0.15));
		expect(at(0.04)).toBe(0);
	});
});

describe('mic amplitude', () => {
	it('adds the mics and leaves out silence', () => {
		expect(micAmplitude([-20, -20])).toBeCloseTo(0.2);
		expect(micAmplitude([-90])).toBe(0);
		expect(micAmplitude([])).toBe(0);
	});
});
