/**
 * Sound settings and the even-volume rule.
 *
 * Each song's loudness is measured once while it is prepared (`songbird-processor loudness`,
 * EBU R128 / ITU-R BS.1770, stored as loudness.json beside the stems). The stage then plays the
 * whole song through one gain so quiet songs come up and loud ones come down, while the stem faders
 * keep working on top. It is always on, with no settings (Trevor, 2026-12-05: "Remove 13, keep 5";
 * 2026-12-06: the Volume and Very quiet songs choices removed, "Remove all six").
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
import { FLAT_TONE, parseSpeakerTone, type SpeakerTone } from './talk-over.ts';

/**
 * The loudness every song is brought to, in LUFS: the "Standard" choice before the choices were
 * removed. The host sets how loud the room is with the master fader and the speakers.
 */
export const TARGET_LUFS = -18;

export interface SoundSettings {
	/** Wired mics through the speakers, with effects (src/lib/core/sound/mic-fx.ts). */
	mics: MicMonitorSettings;
	/** Bass and Treble for the songs and the mics together (talk-over.ts); 0 changes nothing. */
	speakerTone: SpeakerTone;
}

/** A change from the admin: any of the settings, and a partial change to the mics. */
export type SoundChange = Partial<Omit<SoundSettings, 'mics' | 'speakerTone'>> & { mics?: MicMonitorChange; speakerTone?: Partial<SpeakerTone> };

export const DEFAULT_SOUND: SoundSettings = {
	mics: DEFAULT_MIC_MONITOR,
	speakerTone: FLAT_TONE
};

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
	/** No loudness.json yet (an older package, or the measurement failed). */
	| 'unmeasured'
	/** The song measured as silence. */
	| 'silent'
	/** Gain brings the song to the target. */
	| 'target'
	/** The song would need more than MAX_BOOST_DB. */
	| 'max-boost';

export interface SongLevel {
	/** Gain for the whole song, in dB (0 leaves it as mastered). */
	gainDb: number;
	/** The same as a plain multiplier, for a Web Audio GainNode. */
	gain: number;
	reason: SongLevelReason;
}

export function dbToGain(db: number): number {
	return 10 ** (db / 20);
}

const unity = (reason: SongLevelReason): SongLevel => ({ gainDb: 0, gain: 1, reason });

/**
 * The gain a song plays at. A quiet song is brought all the way up, and the stage's limiter, always
 * in (stem-player.ts), catches peaks past the ceiling.
 */
export function songLevel(loudness: Loudness | null): SongLevel {
	if (!loudness) return unity('unmeasured');
	if (loudness.integratedLufs === null) return unity('silent');
	let gainDb = TARGET_LUFS - loudness.integratedLufs;
	let reason: SongLevelReason = 'target';
	if (gainDb > MAX_BOOST_DB) {
		gainDb = MAX_BOOST_DB;
		reason = 'max-boost';
	}
	const rounded = Math.round(gainDb * 100) / 100;
	return { gainDb: rounded, gain: dbToGain(rounded), reason };
}


/** Reads saved settings, filling in anything missing or out of range with the defaults. */
export function upgradeSound(saved: unknown): SoundSettings {
	const sound: SoundSettings = { ...DEFAULT_SOUND, mics: upgradeMicMonitor(undefined), speakerTone: { ...FLAT_TONE } };
	if (typeof saved !== 'object' || saved === null) return sound;
	// One key at a time, so one bad value does not throw away the others.
	for (const [key, value] of Object.entries(saved)) {
		if (key === 'mics') sound.mics = upgradeMicMonitor(value);
		else if (key === 'speakerTone') sound.speakerTone = { ...FLAT_TONE, ...parseSpeakerTone(value) };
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
	if ('speakerTone' in input) {
		const tone = parseSpeakerTone(input.speakerTone);
		if (!tone) return null;
		out.speakerTone = tone;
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
	const { mics, speakerTone, ...rest } = change;
	return {
		...sound,
		...rest,
		mics: mics ? changeMicMonitor(sound.mics, mics) : sound.mics,
		speakerTone: speakerTone ? { ...sound.speakerTone, ...speakerTone } : sound.speakerTone
	};
}
