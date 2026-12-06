/**
 * The range of the song faders and Master (Trevor, 2026-12-06: "we should have our sliders go to
 * 150%, and standardize at 100%"). 100 plays a part as it was recorded, so every part at 100 is the
 * original song; above that is extra room to lift a part. The Soundstage's limiter (stem-player.ts)
 * keeps the louder sum from clipping. Its own module, with no imports, so mixer.ts, master.ts and
 * mic-fx.ts can all read it without an import cycle.
 */

/** The top of a song part's fader and of Master. */
export const MAX_LEVEL = 150;

/** The level that plays a part as recorded: the standard level, and the line drawn across the faders. */
export const FULL_LEVEL = 100;

/** A fader level as a gain: 0 is silent, 100 plays as recorded, 150 is 1.5 times (about 3.5 dB) louder. */
export function levelGain(level: number): number {
	return Math.max(0, Math.min(MAX_LEVEL, Number.isFinite(level) ? level : 0)) / FULL_LEVEL;
}

/** True for a whole-number fader level from 0 to MAX_LEVEL. */
export function isFaderLevel(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_LEVEL;
}
