/**
 * Words for the codes and numbers that `src/lib/core` hands the screens: timing, song prep, song
 * level and the mic monitor. Core decides; this file says it in the screen's language
 * (docs/languages.md, rule 5).
 */
import type { MeterWord } from '#lib/core/lane.ts';
import { timing } from '#lib/core/live-score.ts';
import type { QueueEntry } from '#lib/core/queue.ts';
import { singersOf } from '#lib/core/queue.ts';
import { SLOW_MONITOR_MS, type Preset } from '#lib/core/mic-fx.ts';
import type { PrepStep, SongPrep } from '#lib/core/prep.ts';
import type { Loudness, SongLevel } from '#lib/core/sound.ts';
import { formatDecimal, formatPercent, language } from '#lib/client/language.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

const TIMING = { none: m.timing_none, early: m.timing_early, late: m.timing_late, 'on-beat': m.timing_on_beat };

/** "A little early", "On the beat", from the mean onset in seconds. */
export function timingWords(onset: number | null): string {
	return TIMING[timing(onset)]();
}

const METER: Record<MeterWord, () => string> = {
	'in-tune': m.meter_in_tune,
	'touch-high': m.meter_touch_high,
	'too-high': m.meter_too_high,
	'touch-low': m.meter_touch_low,
	'too-low': m.meter_too_low
};

/** "A touch high", "In tune", for the pitch meter. */
export function meterWords(word: MeterWord): string {
	return METER[word]();
}

/** "Ana", "Ana and Bo", "Ana, Bo, and Cy" in the screen's language. */
export function singerNames(entry: QueueEntry): string {
	return new Intl.ListFormat(language(), { style: 'long', type: 'conjunction' }).format(singersOf(entry));
}

const STEP_WORDS: Record<PrepStep, () => string> = {
	waiting: m.prep_step_waiting,
	finding: m.prep_step_finding,
	downloading: m.prep_step_downloading,
	separating: m.prep_step_separating,
	melody: m.prep_step_melody,
	lyrics: m.prep_step_lyrics,
	ready: m.prep_step_ready,
	failed: m.prep_step_failed
};

/** "about 3 min left", "under a minute left". */
export function timeLeft(seconds: number): string {
	return seconds < 60 ? m.prep_left_under_minute() : m.prep_left_minutes({ minutes: Math.round(seconds / 60) });
}

/** One line for the admin row and the stage: "Removing the vocals · 63% · about 3 min left". */
export function prepLine(prep: SongPrep | undefined): string {
	if (!prep) return STEP_WORDS.waiting();
	if (prep.step === 'failed') return prep.error ?? STEP_WORDS.failed();
	const step = STEP_WORDS[prep.step]();
	const percent = prep.progress !== null && prep.step !== 'ready' && prep.step !== 'waiting' ? formatPercent(prep.progress) : null;
	const left = prep.secondsLeft !== null && prep.step !== 'ready' ? timeLeft(prep.secondsLeft) : null;
	if (percent && left) return m.prep_line_progress_left({ step, percent, left });
	if (percent) return m.prep_line_progress({ step, percent });
	if (left) return m.prep_line_left({ step, left });
	return step;
}

/** What the admin's "Now playing" line says, for example "Measured -10.4 LUFS · turned down 7.6 dB". */
export function songLevelText(loudness: Loudness | null, level: SongLevel): string {
	if (level.reason === 'off') return m.sound_level_off();
	if (!loudness) return m.sound_level_unmeasured();
	if (level.reason === 'silent' || loudness.integratedLufs === null) return m.sound_level_silent();
	const inputs = { lufs: formatDecimal(loudness.integratedLufs, 1), db: formatDecimal(Math.abs(level.gainDb), 1) };
	const on = level.limiter;
	if (level.gainDb > 0.05) {
		if (level.reason === 'peaks') return (on ? m.sound_level_up_peaks_limiter : m.sound_level_up_peaks)(inputs);
		if (level.reason === 'max-boost') return (on ? m.sound_level_up_max_limiter : m.sound_level_up_max)(inputs);
		return (on ? m.sound_level_up_limiter : m.sound_level_up)(inputs);
	}
	if (level.gainDb < -0.05) return (on ? m.sound_level_down_limiter : m.sound_level_down)(inputs);
	return (on ? m.sound_level_same_limiter : m.sound_level_same)(inputs);
}

export const PRESET_LABELS: Record<Preset, () => string> = {
	dry: m.monitor_preset_dry,
	room: m.monitor_preset_room,
	hall: m.monitor_preset_hall,
	stadium: m.monitor_preset_stadium,
	echo: m.monitor_preset_echo
};

/** "Mic to speaker delay 14 ms" once the delay is known. */
export function monitorDelayText(ms: number | null): string {
	return ms === null ? m.monitor_delay_unknown() : m.monitor_delay({ ms: Math.round(ms) });
}

/** What the admin shows for a slow monitor, or null when the delay is fine or unknown. */
export function slowText(ms: number | null): string | null {
	if (ms === null || ms <= SLOW_MONITOR_MS) return null;
	return m.monitor_slow({ ms: Math.round(ms) });
}
