/**
 * The output wave under Master in the host mixer (approved "Output sound" mockup, Trevor
 * 2026-12-05, page "Output sound" on https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): the
 * sound the speakers play, as a wave that moves right to left. The last WAVE_PAST seconds are left
 * of the now line and the next WAVE_AHEAD seconds right of it, the notes lane's window, with a
 * mark under the wave for each second (Trevor picked "B: middle, second marks, Now", 2026-12-05,
 * page "Output wave: scale and now"; the window since 2026-12-12). No loudness scale: the height is against this song at its
 * loudest, not a fixed level. Each part is a layer of its own
 * color, stacked from the bottom up (WAVE_LAYERS), mics on top.
 *
 * The song plays on the Soundstage, not on the host screen, so the wave is not measured from the
 * sound itself: it comes from envelopes.json (each part's loudness 30 times a second, measured on
 * the rented GPU in processor/src/envelope.rs), which the part meters already fetch, after the
 * faders and Master as stem-player.ts plays them. So it costs no traffic and stays in time with
 * the song. Mics come from the level the host screen that plays them measures.
 *
 * Timing (Trevor 2026-12-06: "timing of output feels different from what i hear"): the wave runs
 * on real seconds as the Soundstage's speakers play them. The room's clock less the Soundstage's
 * own output delay (RoomState.stageDelay, as its lyrics use), then through the tempo and the trim
 * plan to song seconds, so the wave moves at the speed the song is heard, skipped parts never show,
 * and a second mark is a real second. Each envelope value is the sound over its frame, so it sits
 * at the frame's middle.
 */
import type { MixSettings, Playback } from '../room/queue.ts';
import { playedLength, songTimeAt, type PlayPlan } from '../playback/trim.ts';
import type { RawEnvelopes } from '../stage/look.ts';
import { STEMS, isMuted, type SongLevel } from './mixer.ts';
import { MASTER } from './master.ts';
import { FULL_LEVEL, levelGain } from './levels.ts';
import { LANE_VIEW } from '../singing/lane.ts';

/**
 * The wave's two looks, switched on the wave's own card (Trevor, 2026-12-12: "Design so A and B can
 * be switched between"): a row for each part (waveRows, mockup B), or every part stacked in one
 * shape (waveColumns, mockup A). Each part opens first, as recommended. This device keeps the pick.
 */
export const WAVE_LOOKS = ['parts', 'together'] as const;
export type WaveLook = (typeof WAVE_LOOKS)[number];
export const WAVE_LOOK_DEFAULT: WaveLook = 'parts';

/** A saved look, or the default for anything else. */
export function parseWaveLook(saved: unknown): WaveLook {
	return (WAVE_LOOKS as readonly unknown[]).includes(saved) ? (saved as WaveLook) : WAVE_LOOK_DEFAULT;
}

/** The layers from the bottom up. */
export const WAVE_LAYERS = ['bass', 'drums', 'other', 'piano', 'guitar', 'backing', 'vocals', 'mics'] as const;
export type WaveLayer = (typeof WAVE_LAYERS)[number];

/**
 * Real seconds shown before and after now: the notes lane's window, so the now line sits at the
 * same place (Trevor, 2026-12-12: "less time in front and behind. probably to match size of the
 * notes lane").
 */
export const WAVE_PAST = LANE_VIEW.before;
export const WAVE_AHEAD = LANE_VIEW.after;

// As processor/src/envelope.rs maps decibels to values: the stem's loud level at TOP, RANGE_DB
// below it at 0, never lower than LOWEST_DB.
const TOP = 230;
const RANGE_DB = 48;
const LOWEST_DB = -70;
/** The wave's full height covers this many dB below the song at its loudest. Our own choice. */
const SHOWN_DB = 48;

/**
 * One envelope value as dB, given its stem's loud level (envelopes.json `loud`), or null for
 * silence. Files from before `loud` was measured put every stem at 0 dB, so each shows at the
 * same size.
 */
export function stemDb(value: number, loud = 0): number | null {
	if (!(value > 0)) return null;
	const floor = Math.max(loud - RANGE_DB, LOWEST_DB);
	return floor + (value / TOP) * Math.max(loud - floor, 1);
}

/**
 * Real seconds since the song started, at what the Soundstage's speakers play now: the room's clock
 * less the Soundstage's delay (seconds), stopped at a pause.
 */
export function heardSeconds(playback: Pick<Playback, 'startedAt' | 'pausedAt'>, now: number, delay: number): number {
	const at = Math.min(now - delay * 1000, playback.pausedAt ?? Infinity);
	return (at - playback.startedAt) / 1000;
}

/** The song second playing at a real second, through the tempo and the trim plan; null before the start and after a plan's end. */
export function songAt(playback: { rate?: number; plan?: PlayPlan }, real: number): number | null {
	const played = real * (playback.rate ?? 1);
	if (played < 0) return null;
	if (!playback.plan) return played;
	return played > playedLength(playback.plan) ? null : songTimeAt(playback.plan, played);
}

export interface WaveWindow {
	/** Real seconds since the song started at the left edge and at the right edge. */
	from: number;
	to: number;
	/** Real seconds at the now line. */
	now: number;
}

/** Where the second marks under the wave sit: each whole real second in the window. */
export function secondMarks(window: Pick<WaveWindow, 'from' | 'to'>): number[] {
	const marks: number[] = [];
	for (let s = Math.ceil(window.from); s <= window.to; s++) marks.push(s);
	return marks;
}

/**
 * The real seconds the wave shows. Normally the wave moves and the now line stays still. With
 * reduced motion the wave stands still and the line moves across, turning to the next page when
 * it reaches WAVE_PAST.
 */
export function waveWindow(t: number, still: boolean): WaveWindow {
	if (!still) return { from: t - WAVE_PAST, to: t + WAVE_AHEAD, now: t };
	const start = Math.floor(t / WAVE_PAST) * WAVE_PAST;
	return { from: start, to: start + WAVE_PAST + WAVE_AHEAD, now: t };
}

export interface WaveColumn {
	/** Real seconds since the song started. */
	t: number;
	/** Each layer's share of the height, 0 to 1; together at most 1. Silent layers are left out. */
	layers: Partial<Record<WaveLayer, number>>;
}

/** The layer a stem is drawn in: its own, or Other for a stem with no fader (such as "instrumental"). */
function layerOf(stem: string): WaveLayer {
	return (STEMS as readonly string[]).includes(stem) ? (stem as SongLevel) : 'other';
}

/** A stem's gain on the Soundstage before Master, as stem-player.ts setMix: its fader, 0 when muted, full without a fader. */
function stemGain(mix: Pick<MixSettings, SongLevel | 'muted'>, stem: string): number {
	if (isMuted(mix, stem)) return 0;
	const set = (STEMS as readonly string[]).includes(stem) ? mix[stem as SongLevel] : FULL_LEVEL;
	return levelGain(set ?? FULL_LEVEL);
}

/** True while Master is muted: the wave then shows grey, at the level it would play. */
export function waveMuted(mix: Pick<MixSettings, 'muted'>): boolean {
	return isMuted(mix, MASTER);
}

/** An envelope value at a song second: each frame's value at its middle, straight lines between; 0 outside the song. */
function valueAt(values: readonly number[], fps: number, song: number): number {
	const at = song * fps - 0.5;
	const i = Math.floor(at);
	const a = values[Math.max(i, 0)];
	const b = values[Math.min(i + 1, values.length - 1)];
	if (a === undefined || b === undefined || i >= values.length) return 0;
	return a + (b - a) * Math.min(1, Math.max(0, at - i));
}

/**
 * The wave's columns, one per envelope frame's length of real time between the window's edges
 * (column `i` at real second i / fps). `song` gives the song second playing at a real second, or
 * null where nothing plays (songAt). The height is the total sound in dB against the song with
 * every part at its loud level and every fader at 100 (parts lifted past 100 can reach the top); the layers share it by how much each adds.
 * Master counts by its slider even while muted (see waveMuted). `mics` gives the mics' amplitude
 * (after their faders and Master) at a column, where known.
 */
export function waveColumns(
	envelopes: RawEnvelopes,
	window: Pick<WaveWindow, 'from' | 'to'>,
	mix: Pick<MixSettings, SongLevel | 'muted' | 'master'>,
	song: (real: number) => number | null = (real) => (real < 0 ? null : real),
	mics?: (column: number) => number | undefined
): WaveColumn[] {
	const { fps, stems } = envelopes;
	const loud = envelopes.loud ?? {};
	const names = Object.keys(stems);
	const master = levelGain(mix.master ?? FULL_LEVEL);
	const reference = names.reduce((sum, name) => sum + 10 ** ((loud[name] ?? 0) / 20), 0) || 1;
	const gains = Object.fromEntries(names.map((name) => [name, stemGain(mix, name) * master]));
	const columns: WaveColumn[] = [];
	for (let column = Math.ceil(window.from * fps - 1e-9); column <= Math.floor(window.to * fps + 1e-9); column++) {
		const t = column / fps;
		const at = song(t);
		const amps: Partial<Record<WaveLayer, number>> = {};
		let total = 0;
		for (const name of names) {
			const db = at === null ? null : stemDb(valueAt(stems[name], fps, at), loud[name]);
			if (db === null || gains[name] === 0) continue;
			const amp = 10 ** (db / 20) * gains[name];
			const layer = layerOf(name);
			amps[layer] = (amps[layer] ?? 0) + amp;
			total += amp;
		}
		const mic = mics?.(column) ?? 0;
		if (mic > 0) {
			amps.mics = mic;
			total += mic;
		}
		const layers: Partial<Record<WaveLayer, number>> = {};
		if (total > 0) {
			const height = Math.max(0, Math.min(1, (20 * Math.log10(total / reference) + SHOWN_DB) / SHOWN_DB));
			for (const layer of WAVE_LAYERS) {
				const amp = amps[layer];
				if (amp && height > 0) layers[layer] = (height * amp) / total;
			}
		}
		columns.push({ t, layers });
	}
	return columns;
}

/** A point of a part's row: how loud the part is and how loud it plays, each 0 to 1 of the row. */
export interface WaveRowPoint {
	/** Real seconds since the song started. */
	t: number;
	/** The part itself, before its fader: full at its own loud level, 0 at SHOWN_DB below it. */
	own: number;
	/** What the speakers play of it, after its fader and Master, on the same scale. */
	plays: number;
}

export interface WaveRow {
	layer: WaveLayer;
	points: WaveRowPoint[];
}

/** The mics' row is full at this RMS level. Our own choice: a voice close to a mic reads about 20 to 10 dB below full scale. */
const MIC_TOP_DB = -10;

/** A level in dB as a share of a row that is full at `top` and empty SHOWN_DB below it. */
function rowShare(db: number, top: number): number {
	return Math.max(0, Math.min(1, (db - top + SHOWN_DB) / SHOWN_DB));
}

/**
 * The wave as one row per part (mockup B, https://claude.ai/artifact/7ixsEjE4E8rJDDY6saLvHG,
 * 2026-12-12), in the faders' order, for the parts this song has. Each row is on the part's own
 * scale, so a quiet part shows as clearly as a loud one, and gives both the part itself and what
 * plays of it: a part turned down still shows where it sings. A stem with no fader (such as
 * "instrumental") goes in Other's row. Master counts by its slider even while muted (see
 * waveMuted). With `mics` (the screen plays them), the mics' row comes last, for what has been
 * heard so far: mics have nothing ahead.
 */
export function waveRows(
	envelopes: RawEnvelopes,
	window: WaveWindow,
	mix: Pick<MixSettings, SongLevel | 'muted' | 'master'>,
	song: (real: number) => number | null = (real) => (real < 0 ? null : real),
	mics?: (column: number) => number | undefined
): WaveRow[] {
	const { fps, stems } = envelopes;
	const loud = envelopes.loud ?? {};
	const master = levelGain(mix.master ?? FULL_LEVEL);
	const groups = new Map<WaveLayer, string[]>();
	for (const name of Object.keys(stems)) groups.set(layerOf(name), [...(groups.get(layerOf(name)) ?? []), name]);
	// `+ 0` makes -0 plain 0.
	const first = Math.ceil(window.from * fps - 1e-9) + 0;
	const last = Math.floor(window.to * fps + 1e-9);
	const rows: WaveRow[] = [];
	for (const layer of STEMS) {
		const names = groups.get(layer);
		if (!names) continue;
		// The row is full at the parts' loud levels together.
		const top = 20 * Math.log10(names.reduce((sum, name) => sum + 10 ** ((loud[name] ?? 0) / 20), 0));
		const points: WaveRowPoint[] = [];
		for (let column = first; column <= last; column++) {
			const t = column / fps;
			const at = song(t);
			let own = 0;
			let plays = 0;
			for (const name of names) {
				const db = at === null ? null : stemDb(valueAt(stems[name], fps, at), loud[name]);
				if (db === null) continue;
				own += 10 ** (db / 20);
				plays += 10 ** (db / 20) * stemGain(mix, name) * master;
			}
			points.push({ t, own: own > 0 ? rowShare(20 * Math.log10(own), top) : 0, plays: plays > 0 ? rowShare(20 * Math.log10(plays), top) : 0 });
		}
		rows.push({ layer, points });
	}
	if (mics) {
		const points: WaveRowPoint[] = [];
		for (let column = first; column <= last && column / fps <= window.now + 1e-9; column++) {
			const amp = mics(column) ?? 0;
			const share = amp > 0 ? rowShare(20 * Math.log10(amp), MIC_TOP_DB) : 0;
			points.push({ t: column / fps, own: share, plays: share });
		}
		rows.push({ layer: 'mics', points });
	}
	return rows;
}

/** A mic level in dB (an RMS reading, as mic-monitor.ts measures it) as an amplitude; 0 below the shown range. */
export function micAmplitude(levelsDb: readonly number[]): number {
	return levelsDb.reduce((sum, db) => (db > -RANGE_DB - 30 ? sum + 10 ** (db / 20) : sum), 0);
}
