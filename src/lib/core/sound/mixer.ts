/**
 * Mixer rules: muting a channel, and the song and mic presets. From the approved mixer mockup
 * (Trevor, 2026-12-04, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): levels change only on
 * the faders, tapping a level's number mutes it and tapping again brings the same level back,
 * song presets hold the song levels, and each mic has its own presets so picking one
 * changes only that mic. Presets the host saves are kept in their own browser.
 */
import { clipGraphemes, foldForSearch } from '../languages/text.ts';
import type { MixSettings } from '../room/queue.ts';
import { isFaderLevel } from './levels.ts';
import { COMPRESSION, ECHO_SPEEDS, PRESETS, SPACES, type MicFx, type Preset } from './mic-fx.ts';

/**
 * The song's parts, each with its own fader, in the order the mixer shows them: lead vocals,
 * backing vocals, then the instruments. The one list of them: the room, the protocol, the mixer
 * and the stage's player all read it, so a new part is added here.
 */
export const STEMS = ['vocals', 'backing', 'drums', 'bass', 'guitar', 'piano', 'other'] as const;
export type SongLevel = (typeof STEMS)[number];
export type SongLevels = Record<SongLevel, number>;

/** At most this many muted channels are kept (seven stems, the master and up to a dozen mics). */
export const MAX_MUTED = 20;
/** At most this many saved presets of each kind, and this many characters in a name. Our own limits. */
export const MAX_SAVED_PRESETS = 24;
export const MAX_PRESET_NAME = 24;

// ----------------------------------------------------------------------------------------------
// Muting

export function isMuted(mix: Pick<MixSettings, 'muted'>, channel: string): boolean {
	return mix.muted.includes(channel);
}

/** The level a channel is heard at: its fader, or 0 while muted. */
export function heardLevel(mix: Pick<MixSettings, 'muted'>, channel: string, level: number): number {
	return isMuted(mix, channel) ? 0 : level;
}

/** The change that mutes a channel, or brings it back at the level its fader still shows. */
export function muteChange(mix: Pick<MixSettings, 'muted'>, channel: string): Pick<MixSettings, 'muted'> {
	const muted = isMuted(mix, channel) ? mix.muted.filter((id) => id !== channel) : [...mix.muted, channel];
	return { muted: muted.slice(-MAX_MUTED) };
}

/** Checks a muted list from a message: channel ids (stems or mic ids), no repeats. */
export function parseMuted(value: unknown): string[] | null {
	if (!Array.isArray(value) || value.length > MAX_MUTED) return null;
	if (!value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)) return null;
	return [...new Set(value as string[])];
}

// ----------------------------------------------------------------------------------------------
// Song presets

export const SONG_PRESETS = ['standard', 'noVocals', 'fullSong'] as const;
export type SongPreset = (typeof SONG_PRESETS)[number];

/**
 * The built-in song presets. Standard is the room's starting mix (DEFAULT_MIX); the others are our
 * own picks. Instruments sit at 100, as recorded (Trevor, 2026-12-06: "standardize at 100%"), so Full
 * song is the original recording. Standard keeps backing vocals well up so the room still hears the
 * harmonies while the lead stays low for the singer: the same balance against the instruments as
 * before (15 and 70 against 85), rounded to fives (our own pick).
 */
export const SONG_PRESET_LEVELS: Record<SongPreset, SongLevels> = {
	standard: { vocals: 20, backing: 80, drums: 100, bass: 100, guitar: 100, piano: 100, other: 100 },
	noVocals: { vocals: 0, backing: 0, drums: 100, bass: 100, guitar: 100, piano: 100, other: 100 },
	fullSong: { vocals: 100, backing: 100, drums: 100, bass: 100, guitar: 100, piano: 100, other: 100 }
};

export interface SavedSongPreset {
	name: string;
	levels: SongLevels;
}

export function songLevels(mix: SongLevels): SongLevels {
	return { vocals: mix.vocals, backing: mix.backing, drums: mix.drums, bass: mix.bass, guitar: mix.guitar, piano: mix.piano, other: mix.other };
}

export function sameSongLevels(a: SongLevels, b: SongLevels): boolean {
	return STEMS.every((key) => a[key] === b[key]);
}

/** The built-in preset the levels match, if any. */
export function matchingSongPreset(levels: SongLevels): SongPreset | null {
	return SONG_PRESETS.find((id) => sameSongLevels(SONG_PRESET_LEVELS[id], levels)) ?? null;
}

/** A mic's level, reverb or echo: 0 to 100 (mic faders stay at 100 at the top). */
function isLevel(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}

function cleanName(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const name = clipGraphemes(value.trim().replace(/\s+/g, ' '), MAX_PRESET_NAME);
	return name ? name : null;
}

function parseSongLevels(value: unknown): SongLevels | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	if (!STEMS.every((key) => isFaderLevel(input[key]))) return null;
	return songLevels(input as unknown as SongLevels);
}

/** Reads saved song presets from storage, dropping anything malformed. */
export function parseSavedSongPresets(value: unknown): SavedSongPreset[] {
	if (!Array.isArray(value)) return [];
	const out: SavedSongPreset[] = [];
	for (const item of value) {
		const name = cleanName((item as { name?: unknown })?.name);
		const levels = parseSongLevels((item as { levels?: unknown })?.levels);
		if (name && levels && !out.some((preset) => sameName(preset.name, name))) out.push({ name, levels });
	}
	return out.slice(0, MAX_SAVED_PRESETS);
}

function sameName(a: string, b: string): boolean {
	return foldForSearch(a) === foldForSearch(b);
}

/**
 * Adds a preset, or replaces the one with the same name (ignoring case and accents). Returns
 * null for an empty name. A new preset past the limit drops the oldest.
 */
export function withSavedPreset<T extends { name: string }>(list: readonly T[], preset: T): T[] | null {
	const name = cleanName(preset.name);
	if (!name) return null;
	const next = { ...preset, name };
	const at = list.findIndex((item) => sameName(item.name, name));
	if (at >= 0) return list.map((item, index) => (index === at ? next : item));
	return [...list, next].slice(-MAX_SAVED_PRESETS);
}

export function withoutPreset<T extends { name: string }>(list: readonly T[], name: string): T[] {
	return list.filter((item) => !sameName(item.name, name));
}

// ----------------------------------------------------------------------------------------------
// Mic presets: the five effect presets are built in; a saved one keeps everything plus the level.

export type MicSound = Pick<MicFx, 'reverb' | 'space' | 'echo' | 'echoSpeed' | 'compressor'>;

export interface SavedMicPreset {
	name: string;
	level: number;
	fx: MicSound;
}

export function micSound(fx: MicFx): MicSound {
	const { reverb, space, echo, echoSpeed, compressor } = fx;
	return { reverb, space, echo, echoSpeed, compressor };
}

export function sameMicSound(a: MicSound, b: MicSound): boolean {
	return (Object.keys(a) as (keyof MicSound)[]).every((key) => a[key] === b[key]);
}

/** True when a mic's level and effects are exactly a saved preset. */
export function matchesMicPreset(preset: SavedMicPreset, fx: MicFx, level: number): boolean {
	return preset.level === level && sameMicSound(preset.fx, micSound(fx));
}

/** The built-in preset a mic's effects match: the one it was set to, unless a fader changed it since. */
export function matchingMicPreset(fx: MicFx): Preset | null {
	return fx.preset === 'custom' ? null : fx.preset;
}

function parseMicSound(value: unknown): MicSound | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	if (!isLevel(input.reverb) || !isLevel(input.echo)) return null;
	if (!(SPACES as readonly unknown[]).includes(input.space)) return null;
	if (!(ECHO_SPEEDS as readonly unknown[]).includes(input.echoSpeed)) return null;
	if (!(COMPRESSION as readonly unknown[]).includes(input.compressor)) return null;
	return input as unknown as MicSound;
}

/** Reads saved mic presets from storage, dropping anything malformed. */
export function parseSavedMicPresets(value: unknown): SavedMicPreset[] {
	if (!Array.isArray(value)) return [];
	const out: SavedMicPreset[] = [];
	for (const item of value) {
		const input = (item ?? {}) as Record<string, unknown>;
		const name = cleanName(input.name);
		const fx = parseMicSound(input.fx);
		if (!name || !fx || !isLevel(input.level) || out.some((preset) => sameName(preset.name, name))) continue;
		const { reverb, space, echo, echoSpeed, compressor } = fx;
		out.push({ name, level: input.level, fx: { reverb, space, echo, echoSpeed, compressor } });
	}
	return out.slice(0, MAX_SAVED_PRESETS);
}

export { PRESETS as MIC_PRESETS };
