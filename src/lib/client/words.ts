/**
 * Words for the codes and numbers that `src/lib/core` hands the screens: timing, song prep, song
 * level and the mic monitor. Core decides; this file says it in the screen's language
 * (docs/languages.md, rule 5).
 */
import type { MeterWord } from '#lib/core/singing/lane.ts';
import { timing } from '#lib/core/singing/live-score.ts';
import type { QueueEntry } from '#lib/core/room/queue.ts';
import { singersOf } from '#lib/core/room/queue.ts';
import { SLOW_MONITOR_MS, type Preset } from '#lib/core/sound/mic-fx.ts';
import type { PrepStep, PrepWarning, SongPrep } from '#lib/core/prep/prep.ts';
import { stepSeconds, type TrackStep } from '#lib/core/prep/prep-track.ts';
import { startClock } from '#lib/core/prep/rental-log.ts';
import { wordsFor } from '#lib/client/problem-words.ts';
import type { Loudness, SongLevel } from '#lib/core/sound/sound.ts';
import type { RoomError, RoomErrorReason } from '#lib/core/room/room-errors.ts';
import type { Fact, FactKind } from '#lib/core/ports.ts';
import { RELAY_CODE_LENGTH, showRelayCode } from '#lib/core/joining/relay.ts';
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
/** The singers' names as a list, or "No singer yet" for a song nobody has taken. */
export function singerNames(entry: QueueEntry): string {
	const names = singersOf(entry);
	if (!names.length) return m.no_singer_yet();
	return new Intl.ListFormat(language(), { style: 'long', type: 'conjunction' }).format(names);
}

const STEP_WORDS: Record<PrepStep, () => string> = {
	waiting: m.prep_step_waiting,
	finding: m.prep_step_finding,
	downloading: m.prep_step_downloading,
	separating: m.prep_step_separating,
	files: m.prep_step_files,
	lyrics: m.prep_step_lyrics,
	ready: m.prep_step_ready,
	failed: m.prep_step_failed
};

/** A song's prep step, such as "Removing the vocals". */
export function prepStepWords(step: PrepStep): string {
	return STEP_WORDS[step]();
}

/** Why a song is not ready, worded from its problem code as on the Problems card. */
export function prepFailure(prep: SongPrep): string {
	if (!prep.problem) return STEP_WORDS.failed();
	return wordsFor({ id: prep.songId, code: prep.problem, at: prep.updatedAt }, 'admin')?.title ?? STEP_WORDS.failed();
}

const WARNING_WORDS: Record<PrepWarning, () => string> = {
	'original-vocals': m.prep_warning_original_vocals,
	'no-melody': m.prep_warning_no_melody,
	'no-lyrics': m.prep_warning_no_lyrics,
	'no-timed-lyrics': m.prep_warning_no_timed_lyrics,
	'no-visuals': m.prep_warning_no_visuals,
	'no-beats': m.prep_warning_no_beats,
	'no-video': m.prep_warning_no_video
};

/** "No notes lane for this song · The lyrics could not be timed" under a ready song. */
export function prepWarnings(warnings: readonly PrepWarning[]): string {
	return warnings.map((warning) => (WARNING_WORDS[warning] ?? STEP_WORDS.ready)()).join(' · ');
}

const TRACK_WORDS: Record<TrackStep, () => string> = {
	find: m.prep_track_find,
	download: m.prep_track_download,
	separate: m.prep_track_separate,
	files: m.prep_track_files,
	lyrics: m.prep_track_lyrics
};

/** The short name of one part of a song's bar: "Download", "Remove vocals". */
export function trackStepWords(step: TrackStep): string {
	return TRACK_WORDS[step]();
}

/** "6 s" under a minute, then "1:12". */
function elapsedWords(seconds: number): string {
	return seconds < 60 ? m.prep_elapsed_seconds({ seconds }) : startClock(seconds * 1000);
}

/**
 * One line for the queue row and the stage, from what the rented GPU reports (approved mockup,
 * Trevor 2026-12-05): "Downloading · 64%", "Removing the vocals · part 2 of 2 · 6 s",
 * "Making the song files · 4 of 7", "In line · 2nd", "Waiting for the GPU to start". The seconds
 * count up while a step reports no share of its own; nothing guesses the time left. `now` is the
 * room's clock; without it the seconds are left out.
 */
export function prepLine(prep: SongPrep | undefined, now?: number): string {
	if (!prep) return STEP_WORDS.waiting();
	if (prep.step === 'failed') return prepFailure(prep);
	const detail = prep.detail;
	if (detail?.gpuStarting) return m.prep_gpu_starting();
	if (detail?.inLine) return m.prep_in_line({ place: detail.inLine });
	if (prep.step === 'waiting' || prep.step === 'ready') return STEP_WORDS[prep.step]();
	const parts = [STEP_WORDS[prep.step]()];
	if (prep.step === 'downloading' && prep.progress !== null) parts.push(formatPercent(prep.progress));
	else if (prep.step === 'separating' && detail?.part && detail.part.of > 1) parts.push(m.prep_part({ at: detail.part.at, of: detail.part.of }));
	else if (prep.step === 'files' && detail?.files) parts.push(m.prep_count({ done: detail.files.done, of: detail.files.of }));
	const seconds = now === undefined || prep.step === 'downloading' || prep.step === 'files' ? null : stepSeconds(prep, now);
	if (seconds !== null && seconds > 0) parts.push(elapsedWords(seconds));
	return parts.join(' · ');
}

/** "Stopped at Download", under a song that could not be made ready. */
export function stoppedWords(step: TrackStep): string {
	return m.prep_stopped_at({ step: trackStepWords(step) });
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

const ROOM_ERROR_WORDS: Record<Exclude<RoomErrorReason, 'delay-heard'>, () => string> = {
	'not-understood': m.roomerr_not_understood,
	'not-allowed': m.roomerr_not_allowed,
	'name-first': m.roomerr_name_first,
	'queue-full': m.roomerr_queue_full,
	'not-in-queue': m.roomerr_not_in_queue,
	'own-songs-only': m.roomerr_own_songs_only,
	'nothing-playing': m.roomerr_nothing_playing,
	'nothing-paused': m.roomerr_nothing_paused,
	'needs-singer': m.roomerr_needs_singer,
	'not-singing': m.roomerr_not_singing,
	'own-part-only': m.roomerr_own_part_only,
	'no-such-mic': m.roomerr_no_such_mic,
	'not-your-mic': m.roomerr_not_your_mic,
	'no-device-id': m.roomerr_no_device_id,
	'phone-mics-off': m.roomerr_phone_mics_off,
	'enough-phone-mics': m.roomerr_enough_phone_mics,
	'song-started': m.roomerr_song_started,
	'already-ending': m.roomerr_already_ending,
	'host-skips-only': m.roomerr_host_skips_only,
	'singers-skip-only': m.roomerr_singers_skip_only,
	'resume-first': m.roomerr_resume_first,
	'intro-skips-off': m.roomerr_intro_skips_off,
	'break-skips-off': m.roomerr_break_skips_off,
	'not-ready-to-skip': m.roomerr_not_ready_to_skip,
	'nothing-to-skip': m.roomerr_nothing_to_skip,
	'nothing-sung': m.roomerr_nothing_sung,
	'night-gone': m.roomerr_night_gone,
	'delay-timeout': m.roomerr_delay_timeout,
	'host-key': m.roomerr_host_key,
	'unknown-screen': m.roomerr_unknown_screen,
	'votes-off': m.roomerr_votes_off,
	'voting-closed': m.roomerr_voting_closed,
	'own-song': m.roomerr_own_song,
	'pick-a-singer': m.roomerr_pick_a_singer,
	'battles-off': m.roomerr_battles_off,
	'challenges-off': m.roomerr_challenges_off,
	'battle-singers': m.roomerr_battle_singers,
	'challenge-self': m.roomerr_challenge_self,
	'already-battle': m.roomerr_already_battle,
	'no-challenge': m.roomerr_no_challenge,
	'not-for-you': m.roomerr_not_for_you,
	'roulette-off': m.roomerr_roulette_off,
	'teams-off': m.roomerr_teams_off,
	'no-such-team': m.roomerr_no_such_team,
	'host-picks-teams': m.roomerr_host_picks_teams,
	'no-team': m.roomerr_no_team,
	'twists-off': m.roomerr_twists_off,
	'no-twists': m.roomerr_no_twists,
	'no-songs': m.roomerr_no_songs,
	'no-singers': m.roomerr_no_singers,
	'nothing-queued': m.roomerr_nothing_queued,
	'no-passes': m.roomerr_no_passes,
	'cannot-pass': m.roomerr_cannot_pass,
	'song-taken': m.roomerr_song_taken,
	'playlist-gone': m.roomerr_playlist_gone,
	'playlist-name': m.roomerr_playlist_name,
	'playlists-full': m.roomerr_playlists_full,
	'playlist-full': m.roomerr_playlist_full,
};

/** Why the room turned a message down, from its reason code (src/lib/core/room/room-errors.ts). */
export function roomErrorWords(error: RoomError): string {
	if (error.reason === 'delay-heard') return m.roomerr_delay_heard({ heard: error.heard ?? 0 });
	return (ROOM_ERROR_WORDS[error.reason] ?? m.roomerr_not_understood)();
}

const FACT_KIND_WORDS: Record<FactKind, () => string> = {
	story: m.fact_kind_story,
	credit: m.fact_kind_credit,
	release: m.fact_kind_release,
	chart: m.fact_kind_chart,
	award: m.fact_kind_award,
	stat: m.fact_kind_stat,
	'lyric-note': m.fact_kind_lyric_note
};

/** "The story", "Credits": the label over a fact (shown in capitals by CSS). */
export function factKindWords(kind: FactKind): string {
	return FACT_KIND_WORDS[kind]();
}

/** Names joined the way the screen's language joins a list: "A, B and C". */
function listOf(names: readonly string[]): string {
	return new Intl.ListFormat(language(), { style: 'long', type: 'conjunction' }).format(names);
}

/** "July 27, 1987", "July 1987" or "1987" in the screen's language, from "1987-07-27", "1987-07" or "1987". */
function factDate(date: string): string {
	const [year, month, day] = date.split('-').map(Number);
	if (!month) return String(year);
	const at = new Date(Date.UTC(year, month - 1, day || 1));
	const options: Intl.DateTimeFormatOptions = day ? { dateStyle: 'long', timeZone: 'UTC' } : { year: 'numeric', month: 'long', timeZone: 'UTC' };
	return new Intl.DateTimeFormat(language(), options).format(at);
}

/** A fact's sentence in the screen's language when Songbird wrote it; otherwise the source's own text. */
export function factText(fact: Fact): string {
	const w = fact.words;
	if (!w) return fact.text;
	switch (w.id) {
		case 'written-by':
			return m.fact_written_by({ names: listOf(w.names) });
		case 'music-words-by':
			return m.fact_music_words_by({ music: listOf(w.music), lyrics: listOf(w.lyrics) });
		case 'produced-by':
			return m.fact_produced_by({ names: listOf(w.names) });
		case 'released': {
			const date = factDate(w.date);
			const hasDay = w.date.length > 7;
			if (w.first) return hasDay ? m.fact_first_released_on({ date }) : m.fact_first_released_in({ date });
			return hasDay ? m.fact_released_on({ date }) : m.fact_released_in({ date });
		}
		case 'number-ones':
			return m.fact_number_ones({ count: w.count, chart: w.chart });
		case 'chart-peak':
			return w.year ? m.fact_chart_peak_year({ rank: w.rank, chart: w.chart, year: w.year }) : m.fact_chart_peak({ rank: w.rank, chart: w.chart });
		case 'award-won':
			return w.year ? m.fact_award_won_year({ award: w.award, year: w.year }) : m.fact_award_won({ award: w.award });
		case 'award-nominated':
			return m.fact_award_nominated({ award: w.award });
		case 'recorded-at':
			return m.fact_recorded_at({ places: listOf(w.places) });
	}
}

/** The room's code as screens show it ("KXP TRM"), or middle dots in the same shape while the room is not open on the relay yet. */
export function shownRoomCode(join: { code: string | null }): string {
	return showRelayCode(join.code ?? '·'.repeat(RELAY_CODE_LENGTH));
}
