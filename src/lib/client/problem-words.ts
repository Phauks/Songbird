/**
 * The words each screen shows for a problem code and for each help page, in the screen's
 * language (docs/languages.md). The codes, severities and help links live in
 * `#lib/core/errors/problems.ts` and `#lib/core/errors/help.ts`; the room server sends codes, never sentences.
 *
 * Wording follows Nielsen Norman Group's error-message guidelines: say what happened in plain
 * words, never blame the person, and offer a constructive next step
 * (https://www.nngroup.com/articles/error-message-guidelines/).
 */
import { isHelpError, type HelpError } from '#lib/core/errors/help.ts';
import { describe, isProblemCode, type Audience, type HelpTopicId, type Problem, type ProblemCode } from '#lib/core/errors/problems.ts';
import { m } from '#lib/paraglide/messages.js';

type Words = (inputs: { subject: string }) => string;

/** Host wording for each code, and gentler wording for the stage and phones where there is some. */
export const PROBLEM_WORDS: Record<ProblemCode, { title: Words; fix: Words; publicTitle?: Words; publicFix?: Words }> = {
	'youtube-blocked': { title: m.problem_youtube_blocked_title, fix: m.problem_youtube_blocked_fix },
	'ytdlp-outdated': { title: m.problem_ytdlp_outdated_title, fix: m.problem_ytdlp_outdated_fix },
	'no-recording': { title: m.problem_no_recording_title, fix: m.problem_no_recording_fix },
	'download-failed': { title: m.problem_download_failed_title, fix: m.problem_download_failed_fix },
	'tools-missing': { title: m.problem_tools_missing_title, fix: m.problem_tools_missing_fix },
	'separator-missing': { title: m.problem_separator_missing_title, fix: m.problem_separator_missing_fix },
	'separation-failed': { title: m.problem_separation_failed_title, fix: m.problem_separation_failed_fix },
	'disk-full': { title: m.problem_disk_full_title, fix: m.problem_disk_full_fix },
	'melody-failed': { title: m.problem_melody_failed_title, fix: m.problem_melody_failed_fix },
	'lyrics-missing': { title: m.problem_lyrics_missing_title, fix: m.problem_lyrics_missing_fix },
	'prep-slow': { title: m.problem_prep_slow_title, fix: m.problem_prep_slow_fix, publicTitle: m.problem_prep_slow_public_title },
	'tool-crashed': { title: m.problem_tool_crashed_title, fix: m.problem_tool_crashed_fix },
	'tool-restarted': { title: m.problem_tool_restarted_title, fix: m.problem_tool_restarted_fix },
	'search-down': { title: m.problem_search_down_title, fix: m.problem_search_down_fix, publicTitle: m.problem_search_down_public_title, publicFix: m.problem_search_down_public_fix },
	'room-restored': { title: m.problem_room_restored_title, fix: m.problem_room_restored_fix },
	'room-reset': { title: m.problem_room_reset_title, fix: m.problem_room_reset_fix },
	'server-restarted': { title: m.problem_server_restarted_title, fix: m.problem_server_restarted_fix },
	'tunnel-failed': { title: m.problem_tunnel_failed_title, fix: m.problem_tunnel_failed_fix },
	'tunnel-changed': { title: m.problem_tunnel_changed_title, fix: m.problem_tunnel_changed_fix },
	'mic-silent': { title: m.problem_mic_silent_title, fix: m.problem_mic_silent_fix },
	'mic-blocked': { title: m.problem_mic_blocked_title, fix: m.problem_mic_blocked_fix, publicTitle: m.problem_mic_blocked_public_title, publicFix: m.problem_mic_blocked_public_fix },
	unknown: { title: m.problem_unknown_title, fix: m.problem_unknown_fix },
};

/** The words a given screen shows for a problem. Null when that screen does not show it. */
export function wordsFor(problem: Problem, audience: Audience): { title: string; fix: string } | null {
	const info = describe(problem.code);
	if (!info.audiences.includes(audience)) return null;
	const words = PROBLEM_WORDS[problem.code];
	const inputs = { subject: problem.subject?.trim() || defaultSubject(problem.code) };
	if (audience !== 'admin' && words.publicTitle) return { title: words.publicTitle(inputs), fix: words.publicFix?.(inputs) ?? '' };
	return { title: words.title(inputs), fix: words.fix(inputs) };
}

const HELP_ERROR_WORDS: Record<HelpError, () => string> = {
	'not-available': m.helperr_not_available,
	'update-failed': m.helperr_update_failed,
	'problem-gone': m.helperr_problem_gone,
	'unknown-action': m.common_did_not_work
};

/**
 * The words for a refused host call, from the `reason` (help.ts) or problem `code` the room
 * server answered with. Its English `error` text is never shown.
 */
export function refusalWords(body: { reason?: unknown; code?: unknown }): string {
	if (isHelpError(body.reason)) return HELP_ERROR_WORDS[body.reason]();
	if (isProblemCode(body.code)) return PROBLEM_WORDS[body.code].title({ subject: defaultSubject(body.code) });
	return m.common_did_not_work();
}

function defaultSubject(code: ProblemCode): string {
	if (code === 'mic-silent' || code === 'mic-blocked') return m.problem_subject_mic();
	if (code === 'tool-crashed' || code === 'tool-restarted') return m.problem_subject_helper();
	return m.problem_subject_song();
}

/** The words of each help page: a title, a summary, and one line per step in `HELP` (help.ts). */
export const HELP_WORDS: Record<HelpTopicId, { title: () => string; summary: () => string; steps: (() => string)[] }> = {
	youtube: { title: m.helptopic_youtube_title, summary: m.helptopic_youtube_summary, steps: [m.helptopic_youtube_step_1, m.helptopic_youtube_step_2, m.helptopic_youtube_step_3, m.helptopic_youtube_step_4] },
	'slow-prep': { title: m.helptopic_slow_prep_title, summary: m.helptopic_slow_prep_summary, steps: [m.helptopic_slow_prep_step_1, m.helptopic_slow_prep_step_2, m.helptopic_slow_prep_step_3, m.helptopic_slow_prep_step_4] },
	'mic-not-heard': { title: m.helptopic_mic_not_heard_title, summary: m.helptopic_mic_not_heard_summary, steps: [m.helptopic_mic_not_heard_step_1, m.helptopic_mic_not_heard_step_2, m.helptopic_mic_not_heard_step_3, m.helptopic_mic_not_heard_step_4] },
	'guests-cant-join': { title: m.helptopic_guests_cant_join_title, summary: m.helptopic_guests_cant_join_summary, steps: [m.helptopic_guests_cant_join_step_1, m.helptopic_guests_cant_join_step_2, m.helptopic_guests_cant_join_step_3, m.helptopic_guests_cant_join_step_4] },
	'crash-recovery': { title: m.helptopic_crash_recovery_title, summary: m.helptopic_crash_recovery_summary, steps: [m.helptopic_crash_recovery_step_1, m.helptopic_crash_recovery_step_2, m.helptopic_crash_recovery_step_3] },
	'disk-space': { title: m.helptopic_disk_space_title, summary: m.helptopic_disk_space_summary, steps: [m.helptopic_disk_space_step_1, m.helptopic_disk_space_step_2] },
	'fixed-address': {
		title: m.helptopic_fixed_address_title,
		summary: m.helptopic_fixed_address_summary,
		steps: [m.helptopic_fixed_address_step_1, m.helptopic_fixed_address_step_2, m.helptopic_fixed_address_step_3, m.helptopic_fixed_address_step_4, m.helptopic_fixed_address_step_5]
	},
};
