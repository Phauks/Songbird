/**
 * Words for the Device check screen. Checks send ids, verdicts and fact codes
 * (src/lib/core/checks/); this file turns them into the screen's language (docs/languages.md).
 * A new check adds its name here, and words for any new fact it reports.
 */
import type { CheckFact, CheckResult, Verdict } from '#lib/core/checks/device-check.ts';
import { language } from '#lib/client/language.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

const NAMES: Record<string, () => string> = {
	'vocal-removal': m.device_check_name_vocal_removal,
	'word-timing': m.device_check_name_word_timing,
	'beats-and-bars': m.device_check_name_beats_and_bars,
	melody: m.device_check_name_melody,
	'even-volume': m.device_check_name_even_volume,
	'song-downloads': m.device_check_name_song_downloads,
	'guests-anywhere': m.device_check_name_guests_anywhere,
	'rented-gpu': m.device_check_name_rented_gpu,
	'stage-visuals': m.device_check_name_stage_visuals,
	'key-and-tempo': m.device_check_name_key_and_tempo,
	'vocal-removal-full-song': m.device_check_name_vocal_removal_full_song
};

export function checkName(id: string): string {
	return NAMES[id]?.() ?? m.device_check_name_other({ id });
}

const CHIPS: Record<Verdict, () => string> = {
	ready: m.device_check_chip_ready,
	slow: m.device_check_chip_slow,
	cloud: m.device_check_chip_cloud,
	'not-here': m.device_check_chip_not_here,
	'not-set-up': m.device_check_chip_not_set_up,
	failed: m.device_check_chip_failed
};

export function verdictWord(verdict: Verdict): string {
	return CHIPS[verdict]();
}

function whole(n: number): string {
	return new Intl.NumberFormat(language(), { maximumFractionDigits: 0 }).format(n);
}

/** "2 min 40 s", or "12 s" under a minute. */
export function duration(seconds: number): string {
	const total = Math.max(0, Math.round(seconds));
	if (total < 60) return m.device_check_seconds({ seconds: whole(total) });
	return m.device_check_minutes_seconds({ minutes: whole(Math.floor(total / 60)), seconds: whole(total % 60) });
}

/** "16 GB" or "512 MB", in the screen's language. */
export function size(bytes: number): string {
	const gb = bytes / 1e9;
	const [value, unit] = gb >= 1 ? [gb, 'gigabyte'] : [bytes / 1e6, 'megabyte'];
	return new Intl.NumberFormat(language(), { style: 'unit', unit, maximumFractionDigits: value < 10 ? 1 : 0 }).format(value);
}

function fact(result: CheckResult, code: string): CheckFact['value'] | undefined {
	return result.facts.find((f) => f.code === code)?.value;
}

/** The line under a check's name. */
export function checkDetail(result: CheckResult): string {
	if (fact(result, 'stopped') === true) return m.device_check_detail_stopped();
	if (result.verdict === 'failed' && fact(result, 'error') !== undefined) return m.device_check_detail_failed();
	switch (result.id) {
		case 'song-downloads': {
			const version = fact(result, 'downloader-version');
			return version ? m.device_check_detail_downloader({ version: String(version) }) : m.device_check_detail_no_downloader();
		}
		case 'guests-anywhere': {
			const relay = fact(result, 'relay');
			if (relay === 'reachable') return m.device_check_detail_relay_reachable();
			return relay === 'unreachable' ? m.device_check_detail_relay_unreachable() : m.device_check_detail_relay_off();
		}
		case 'rented-gpu':
			return result.verdict === 'cloud' ? m.device_check_detail_gpu_on() : m.device_check_detail_gpu_off();
		case 'stage-visuals': {
			const fps = fact(result, 'fps');
			if (typeof fps !== 'number') return m.device_check_detail_no_webgl();
			return result.verdict === 'slow' ? m.device_check_detail_fps_slow({ fps: whole(fps) }) : m.device_check_detail_fps({ fps: whole(fps) });
		}
		case 'key-and-tempo': {
			const speed = fact(result, 'faster-than-playing');
			return typeof speed === 'number' ? m.device_check_detail_stretch({ speed: whole(speed) }) : m.device_check_detail_no_worklet();
		}
	}
	if (result.verdict === 'not-set-up') return m.device_check_detail_not_set_up_model();
	if (result.verdict === 'not-here') return m.device_check_detail_not_here();
	if (result.verdict === 'slow') return m.device_check_detail_slow_prep();
	const engine = fact(result, 'engine');
	if (typeof engine === 'string') return m.device_check_detail_engine({ engine });
	const start = fact(result, 'start-up');
	// Under a second to start is not worth a line.
	return typeof start === 'number' && start >= 1 ? m.device_check_detail_start_up({ time: duration(start) }) : '';
}

/** "about 2 min 40 s" for a timed step, else nothing. */
export function checkTime(result: CheckResult): string {
	return result.secondsPerSong !== undefined && Number.isFinite(result.secondsPerSong) ? m.device_check_about({ time: duration(result.secondsPerSong) }) : '';
}
