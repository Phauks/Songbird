/**
 * Sound settings and the even-volume rule.
 *
 * Each song's loudness is measured once while it is prepared (`songbird-processor loudness`,
 * EBU R128 / ITU-R BS.1770, stored as loudness.json beside the stems). The stage then plays the
 * whole song through one gain so quiet songs come up and loud ones come down, while the stem faders
 * keep working on top. Every step can be switched off (Trevor, 2026-12-03: "all our processing of
 * audio should be able to be configured or enabled and disabled").
 *
 * Defaults come from the approved proposal (https://claude.ai/artifact/4GNLW8qEECBHpCZvXg6njv):
 * -18 LUFS is the ReplayGain 2.0 reference level (https://wiki.hydrogenaud.io/index.php/ReplayGain)
 * and -1 dBTP is the peak ceiling AES gives for streamed audio and loudgain's default
 * (https://github.com/Moonbase59/loudgain).
 */

import {
	DEFAULT_MIC_MONITOR,
	changeMicMonitor,
	parseMicMonitorChange,
	upgradeMicMonitor,
	type MicMonitorChange,
	type MicMonitorSettings
} from './mic-fx.ts';

/** Loudness targets the admin offers, in LUFS: Quieter, Standard, Louder, Loudest. */
export const LOUDNESS_TARGETS = [-20, -18, -16, -14] as const;
export type LoudnessTarget = (typeof LOUDNESS_TARGETS)[number];

/**
 * What happens when reaching the target would push a song's peaks past the ceiling:
 * `clip-safe` turns it up only as far as its peaks allow ("Never distort"), `limiter` turns it
 * all the way up and a limiter on the stage catches the peaks ("Bring all the way up").
 */
export const QUIET_SONG_MODES = ['clip-safe', 'limiter'] as const;
export type QuietSongMode = (typeof QUIET_SONG_MODES)[number];

export interface SoundSettings {
	/** Even out song volume. Off plays every song at the level it was mastered at. */
	evenVolume: boolean;
	target: LoudnessTarget;
	quietSongs: QuietSongMode;
	/** Wired mics through the speakers, with effects (src/lib/core/mic-fx.ts). */
	mics: MicMonitorSettings;
}

/** A change from the admin: any of the settings, and a partial change to the mics. */
export type SoundChange = Partial<Omit<SoundSettings, 'mics'>> & { mics?: MicMonitorChange };

export const DEFAULT_SOUND: SoundSettings = {
	evenVolume: true,
	target: -18,
	quietSongs: 'clip-safe',
	mics: DEFAULT_MIC_MONITOR
};

/** Highest true peak a song may reach after its gain, in dBTP. */
export const PEAK_CEILING_DBTP = -1;

/**
 * The most a song is ever turned up, in dB, in either mode. Our own limit: a nearly silent
 * recording (a spoken intro, a broken file) should not be boosted into a blast.
 */
export const MAX_BOOST_DB = 12;

/** Matches LOUDNESS_TAG in processor/src/loudness.rs. */
export const LOUDNESS_TAG = 'ebur128-bs1770-1';

/** loudness.json from the processor. */
export interface Loudness {
	loudnessTag: string;
	/** Integrated loudness in LUFS; null for silence. */
	integratedLufs: number | null;
	/** Highest true peak in dBTP; null for silence. */
	truePeakDbtp: number | null;
	/** Loudness range in LU; null when unknown. */
	loudnessRangeLu: number | null;
	seconds: number;
}

/** Reads loudness.json as the processor writes it (snake case), or null when it is not one. */
export function parseLoudness(raw: unknown): Loudness | null {
	if (typeof raw !== 'object' || raw === null) return null;
	const input = raw as Record<string, unknown>;
	const numberOrNull = (value: unknown) =>
		value === null || value === undefined ? null : typeof value === 'number' && Number.isFinite(value) ? value : undefined;
	const integratedLufs = numberOrNull(input.integrated_lufs);
	const truePeakDbtp = numberOrNull(input.true_peak_dbtp);
	const loudnessRangeLu = numberOrNull(input.loudness_range_lu);
	if (typeof input.loudness_tag !== 'string') return null;
	if (integratedLufs === undefined || truePeakDbtp === undefined || loudnessRangeLu === undefined) return null;
	if (typeof input.seconds !== 'number' || !Number.isFinite(input.seconds)) return null;
	return { loudnessTag: input.loudness_tag, integratedLufs, truePeakDbtp, loudnessRangeLu, seconds: input.seconds };
}

export type SongLevelReason =
	/** Even volume is switched off. */
	| 'off'
	/** No loudness.json yet (an older package, or the measurement failed). */
	| 'unmeasured'
	/** The song measured as silence. */
	| 'silent'
	/** Gain brings the song to the target. */
	| 'target'
	/** Clip-safe: the song's peaks stopped it short of the target. */
	| 'peaks'
	/** The song would need more than MAX_BOOST_DB. */
	| 'max-boost';

export interface SongLevel {
	/** Gain for the whole song, in dB (0 leaves it as mastered). */
	gainDb: number;
	/** The same as a plain multiplier, for a Web Audio GainNode. */
	gain: number;
	/** Whether the stage should put a limiter after the gain. */
	limiter: boolean;
	reason: SongLevelReason;
}

export function dbToGain(db: number): number {
	return 10 ** (db / 20);
}

const unity = (reason: SongLevelReason): SongLevel => ({ gainDb: 0, gain: 1, limiter: false, reason });

/** The gain a song plays at under these settings. */
export function songLevel(loudness: Loudness | null, settings: SoundSettings): SongLevel {
	if (!settings.evenVolume) return unity('off');
	if (!loudness) return unity('unmeasured');
	if (loudness.integratedLufs === null) return unity('silent');
	let gainDb = settings.target - loudness.integratedLufs;
	let reason: SongLevelReason = 'target';
	if (gainDb > MAX_BOOST_DB) {
		gainDb = MAX_BOOST_DB;
		reason = 'max-boost';
	}
	const peak = loudness.truePeakDbtp;
	let limiter = false;
	if (peak !== null) {
		const headroom = PEAK_CEILING_DBTP - peak;
		if (settings.quietSongs === 'clip-safe') {
			if (gainDb > headroom) {
				gainDb = headroom;
				reason = 'peaks';
			}
		} else {
			limiter = peak + gainDb > PEAK_CEILING_DBTP;
		}
	}
	const rounded = Math.round(gainDb * 100) / 100;
	return { gainDb: rounded, gain: dbToGain(rounded), limiter, reason };
}

/** What the admin's "Now playing" line says, for example "Measured -10.4 LUFS · turned down 7.6 dB". */
export function songLevelText(loudness: Loudness | null, level: SongLevel): string {
	if (level.reason === 'off') return 'Even volume is off: songs play as they were mastered.';
	if (!loudness) return 'Not measured yet: playing at its own level.';
	if (level.reason === 'silent' || loudness.integratedLufs === null) return 'Measured as silent: playing at its own level.';
	const measured = `Measured ${loudness.integratedLufs.toFixed(1)} LUFS`;
	const amount = Math.abs(level.gainDb).toFixed(1);
	let change = level.gainDb > 0.05 ? `turned up ${amount} dB` : level.gainDb < -0.05 ? `turned down ${amount} dB` : 'already at the target';
	if (level.reason === 'peaks') change += ', as far as its peaks allow';
	if (level.reason === 'max-boost') change += ', the most it is ever raised';
	if (level.limiter) change += ', limiter on';
	return `${measured} · ${change}`;
}

/** Reads saved settings, filling in anything missing or out of range with the defaults. */
export function upgradeSound(saved: unknown): SoundSettings {
	const sound: SoundSettings = { ...DEFAULT_SOUND, mics: upgradeMicMonitor(undefined) };
	if (typeof saved !== 'object' || saved === null) return sound;
	// One key at a time, so one bad value does not throw away the others.
	for (const [key, value] of Object.entries(saved)) {
		if (key === 'mics') sound.mics = upgradeMicMonitor(value);
		else {
			const { mics: _ignored, ...plain } = parseSoundSettings({ [key]: value }) ?? {};
			Object.assign(sound, plain);
		}
	}
	return sound;
}

/**
 * Checks a change from the admin. Unknown keys are ignored; a known key with a bad value refuses
 * the whole change. Returns null when nothing valid is left.
 */
export function parseSoundSettings(value: unknown): SoundChange | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: SoundChange = {};
	if ('evenVolume' in input) {
		if (typeof input.evenVolume !== 'boolean') return null;
		out.evenVolume = input.evenVolume;
	}
	if ('target' in input) {
		if (!LOUDNESS_TARGETS.includes(input.target as LoudnessTarget)) return null;
		out.target = input.target as LoudnessTarget;
	}
	if ('quietSongs' in input) {
		if (!QUIET_SONG_MODES.includes(input.quietSongs as QuietSongMode)) return null;
		out.quietSongs = input.quietSongs as QuietSongMode;
	}
	if ('mics' in input) {
		const mics = parseMicMonitorChange(input.mics);
		if (!mics) return null;
		out.mics = mics;
	}
	return Object.keys(out).length ? out : null;
}

/** Applies an admin change to the room's sound settings. */
export function changeSound(sound: SoundSettings, change: SoundChange): SoundSettings {
	const { mics, ...rest } = change;
	return { ...sound, ...rest, mics: mics ? changeMicMonitor(sound.mics, mics) : sound.mics };
}
