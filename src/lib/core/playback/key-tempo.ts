/**
 * Key and tempo change: the rules, kept apart from any audio engine.
 *
 * The plan ("Key and tempo change for Songbird", https://claude.ai/artifact/TNQfcbpWuY5gLC7eZSamHv):
 * the stage shifts vocals, bass and other live with Signalsmith Stretch, and never pitch-shifts the
 * drum stem, since drums have no key. Our own test kept drum transients at 35.0 of the original 39.3
 * that way, against 17.7 when the whole mix was shifted. Every step can be configured or turned
 * off (Trevor, 2026-12-03: "all our processing of audio should be able to be configured or enabled
 * and disabled").
 *
 * Nothing on disk is rescaled for tempo. Lyrics, melody notes and scoring stay in song seconds;
 * playback runs the song clock at `rate` song seconds per real second (playedSecondsAt).
 */

/** How the stage changes key and tempo. */
export type KeyTempoEngine =
	/** Signalsmith Stretch in the stage's Web Audio, default preset: changes are heard within about 120 ms. */
	| 'live'
	/** The same, with Signalsmith's cheaper preset: less CPU, about 140 ms. */
	| 'live-light';

/**
 * Shifting the stems ahead on the rented GPU ("rendered") was dropped (Trevor, 2026-12-04: "then let
 * us not prepare ahead"), since live change used about 7% of one core in our test (key and tempo
 * report). A room saved with it plays live.
 */
export const KEY_TEMPO_ENGINES: readonly KeyTempoEngine[] = ['live', 'live-light'];

export interface KeyTempoSettings {
	/** Master switch. Off: plain playback, no stretcher loaded, key 0 and tempo 1.00x. */
	enabled: boolean;
	/** Allow key changes. */
	key: boolean;
	/** Allow tempo changes. */
	tempo: boolean;
	/** Never pitch-shift the drum stem; it is only stretched when the tempo changes. */
	keepDrums: boolean;
	engine: KeyTempoEngine;
	/** Keep the original singer's voice character when the vocals stem is shifted (formant compensation). */
	formant: boolean;
	/** Largest key change either way, in semitones. */
	keyRange: number;
	/** Slowest and fastest tempo, as a playback rate. */
	minRate: number;
	maxRate: number;
	/** Limiter on the stage's mix bus: shifted audio peaked up to 4 dB higher in our tests. */
	limiter: boolean;
}

export const DEFAULT_KEY_TEMPO: KeyTempoSettings = {
	enabled: true,
	key: true,
	tempo: true,
	keepDrums: true,
	engine: 'live',
	formant: false,
	keyRange: 6,
	// The widest range by default (Trevor, 2026-12-04: ".5 to 1.5x please").
	minRate: 0.5,
	maxRate: 1.5,
	limiter: true
};

/**
 * Outer limits the host can widen the ranges to. Signalsmith "can handle a wide-range of
 * pitch-shifts (multiple octaves) but time-stretching sounds best for more modest changes (between
 * 0.75x and 1.5x)" (https://github.com/Signalsmith-Audio/signalsmith-stretch).
 */
export const MAX_KEY_RANGE = 12;
export const RATE_LIMITS = { min: 0.5, max: 1.5 } as const;

/** Slower than this, stretching may sound less natural (Signalsmith's note above), so the host sees a hint. */
export const ROUGH_BELOW_RATE = 0.75;

/** Whether a tempo is slow enough that the host should hear a hint about the sound. */
export function roughTempo(rate: number): boolean {
	return rate < ROUGH_BELOW_RATE;
}

/** Stems that carry a key. Anything else the separator makes (an "instrumental", say) is treated the same. */
export const DRUM_STEMS: readonly string[] = ['drums'];

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Checks settings from a message or a saved room; anything malformed gives null. Partial: only the fields sent. */
export function parseKeyTempoSettings(value: unknown): Partial<KeyTempoSettings> | null {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<KeyTempoSettings> = {};
	for (const flag of ['enabled', 'key', 'tempo', 'keepDrums', 'formant', 'limiter'] as const) {
		if (!(flag in input)) continue;
		if (typeof input[flag] !== 'boolean') return null;
		out[flag] = input[flag] as boolean;
	}
	if ('engine' in input) {
		const engine = input.engine === 'rendered' ? 'live' : input.engine;
		if (!KEY_TEMPO_ENGINES.includes(engine as KeyTempoEngine)) return null;
		out.engine = engine as KeyTempoEngine;
	}
	if ('keyRange' in input) {
		const range = input.keyRange;
		if (typeof range !== 'number' || !Number.isInteger(range) || range < 1 || range > MAX_KEY_RANGE) return null;
		out.keyRange = range;
	}
	for (const edge of ['minRate', 'maxRate'] as const) {
		if (!(edge in input)) continue;
		const rate = input[edge];
		if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < RATE_LIMITS.min || rate > RATE_LIMITS.max) return null;
		out[edge] = round2(rate);
	}
	return Object.keys(out).length ? out : null;
}

/** Merges a change into the room's settings, keeping minRate <= 1 <= maxRate so 1.00x is always allowed. */
export function withKeyTempo(current: KeyTempoSettings, change: Partial<KeyTempoSettings>): KeyTempoSettings {
	const next = { ...current, ...change };
	next.minRate = Math.min(next.minRate, 1);
	next.maxRate = Math.max(next.maxRate, 1);
	return next;
}

/** The key change the room may use: a whole number of semitones in range, or 0 when switched off. */
export function allowedKey(settings: KeyTempoSettings, semitones: number): number {
	if (!settings.enabled || !settings.key || !Number.isFinite(semitones)) return 0;
	return Math.max(-settings.keyRange, Math.min(settings.keyRange, Math.round(semitones)));
}

/** The playback rate the room may use, to 0.01, or 1 when switched off. */
export function allowedRate(settings: KeyTempoSettings, rate: number): number {
	if (!settings.enabled || !settings.tempo || !Number.isFinite(rate) || rate <= 0) return 1;
	return round2(Math.max(settings.minRate, Math.min(settings.maxRate, rate)));
}

/** What the stage should play with: no stretcher at all when the master switch is off. */
export function transportKind(settings: KeyTempoSettings): 'plain' | KeyTempoEngine {
	return settings.enabled ? settings.engine : 'plain';
}

/**
 * What happens to one stem at a key (semitones) and tempo (rate): `shift` (the stretcher every part
 * shares, at the room's key and tempo), `stretch` (a stretcher of its own at 0 semitones: tempo
 * only) or `direct` (played as it is). At the song's own key and tempo every stem plays as it is.
 *
 * Drums never move key, unless the host turned "Leave drums unshifted" off. For a tempo change at
 * the song's key they go through the shared stretcher with the other parts: separated parts share
 * some of each other's sound, and stretched together that sound stays in step. On two songs split
 * into six parts, the shared stretcher came out about 0.4 dB closer to the original's spectrum at
 * 0.6x to 1.5x than drums on a stretcher of their own (our own measurement, thread "Fix key and
 * tempo changes sounding bad", 2026-12-05). With a key change they play as they are at 1.00x, and
 * on their own stretcher at other tempos.
 */
export function stemRoute(stem: string, settings: KeyTempoSettings, rate: number, key: number): 'shift' | 'stretch' | 'direct' {
	if (!settings.enabled || (key === 0 && rate === 1)) return 'direct';
	if (key !== 0 && settings.keepDrums && DRUM_STEMS.includes(stem)) return rate === 1 ? 'direct' : 'stretch';
	return 'shift';
}

/** The part of RoomState.playback this file needs. `rate` is absent in rooms saved before tempo existed. */
export interface RatedPlayback {
	startedAt: number;
	pausedAt: number | null;
	rate?: number;
}

/**
 * Seconds of the song played by server time `now` (milliseconds), with the tempo applied: it runs
 * `rate` seconds per real second from `startedAt`, and stands still while paused. Can be negative
 * during a countdown. With no trim plan this is the song time; with one, the trim rules map it to
 * original song time (queue.ts songSecondsAt, "Trim long intros" thread).
 */
export function playedSecondsAt(playback: RatedPlayback, now: number): number {
	const until = playback.pausedAt === null ? now : Math.min(now, playback.pausedAt);
	return ((until - playback.startedAt) / 1000) * (playback.rate ?? 1);
}

/**
 * The playback after a tempo change at `now`: `startedAt` moves so the song carries on from the
 * same point at the new rate. Works while paused too (the pause point keeps its song time).
 */
export function changeRate<P extends RatedPlayback>(playback: P, rate: number, now: number): P {
	const old = playback.rate ?? 1;
	if (rate === old) return playback;
	const at = playback.pausedAt ?? now;
	const song = ((at - playback.startedAt) / 1000) * old;
	return { ...playback, startedAt: at - (song / rate) * 1000, rate };
}

/** Real seconds a stretch of song takes at a rate: for wait times in the queue. */
export function realSeconds(songSeconds: number, rate = 1): number {
	return songSeconds / rate;
}

/** One press of the Tempo stepper (approved controls mockup, 2026-12-03). */
export const TEMPO_STEP = 0.05;

/** The key one stepper press up (+1) or down (-1), within the room's range. */
export function stepKey(settings: KeyTempoSettings, key: number, direction: 1 | -1): number {
	return allowedKey(settings, key + direction);
}

/** The tempo one stepper press faster (+1) or slower (-1), on the 0.05 grid and within range. */
export function stepRate(settings: KeyTempoSettings, rate: number, direction: 1 | -1): number {
	// The next grid point that way, so a rate off the grid (a range edge like 0.83) lands on it.
	const near = 1e-6;
	const next = direction > 0 ? Math.ceil((rate + near) / TEMPO_STEP) : Math.floor((rate - near) / TEMPO_STEP);
	return allowedRate(settings, next * TEMPO_STEP);
}

/** The choices for the range pickers: key 1 to 12 each way, slowest 0.50 to 1.00, fastest 1.00 to 1.50. */
export function rangeChoices(): { keyRange: number[]; minRate: number[]; maxRate: number[] } {
	const steps = (from: number, to: number) =>
		Array.from({ length: Math.round((to - from) / TEMPO_STEP) + 1 }, (_, i) => round2(from + i * TEMPO_STEP));
	return {
		keyRange: Array.from({ length: MAX_KEY_RANGE }, (_, i) => i + 1),
		minRate: steps(RATE_LIMITS.min, 1),
		maxRate: steps(1, RATE_LIMITS.max)
	};
}

/** Whether the stage should say the song is changed: what the chips show (null when original). */
export function keyTempoChips(mix: { key: number; tempo: number }): { key: number | null; tempo: number | null } {
	return { key: mix.key !== 0 ? mix.key : null, tempo: mix.tempo !== 1 ? mix.tempo : null };
}
