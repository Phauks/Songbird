/**
 * The host's Separation model setting, in Settings > Song parts (Trevor, 2026-12-11: "Offer both in
 * Settings"): the model that splits each song into its six parts on the rented GPU, after the
 * karaoke model has taken out the lead singer (processor/src/package.rs). Both models give the same
 * six parts under the same names, so the room, the mixer and the files do not change with it.
 *
 * - `bs-roformer-sw`: BS-RoFormer SW. The default (Trevor, 2026-12-11: "BS RoFormer looks better to
 *   me"; the default on the card he picked). Clearer parts: MVSEP scores it 3 to 6 dB SDR higher on
 *   every part (https://mvsep.com/en/algorithms). Measured 7.0 to 7.8 s for a 4-minute song on an
 *   RTX 5090 with a fast processor, about 4 s more than HT-Demucs (our own rented tests, 2026-12-11).
 * - `htdemucs6`: HT-Demucs 6-stem, the model every song used before. Faster, with more of each part
 *   heard in the others.
 *
 * A change applies to songs prepared after it: songs already prepared keep their parts.
 */

export const SEPARATION_MODELS = ['bs-roformer-sw', 'htdemucs6'] as const;
export type SeparationModel = (typeof SEPARATION_MODELS)[number];

/** The ids are the worker's model ids (processor/engine.toml `[models.<id>]`). */
export const DEFAULT_SEPARATION_MODEL: SeparationModel = 'bs-roformer-sw';

export function isSeparationModel(value: unknown): value is SeparationModel {
	return typeof value === 'string' && (SEPARATION_MODELS as readonly string[]).includes(value);
}

/** The host's song parts settings, kept with the host from room to room (relay/src/song-parts-settings.ts). */
export interface SongPartsSettings {
	model: SeparationModel;
}

export const DEFAULT_SONG_PARTS_SETTINGS: SongPartsSettings = { model: DEFAULT_SEPARATION_MODEL };

/** A change the host page sent, keeping only what is valid; null when nothing is. */
export function parseSongPartsSettings(input: unknown): Partial<SongPartsSettings> | null {
	if (!input || typeof input !== 'object') return null;
	const raw = input as Record<string, unknown>;
	return isSeparationModel(raw.model) ? { model: raw.model } : null;
}

/** Saved settings with anything missing or no longer valid put back to the default. */
export function upgradeSongPartsSettings(saved: unknown): SongPartsSettings {
	return { ...DEFAULT_SONG_PARTS_SETTINGS, ...parseSongPartsSettings(saved) };
}
