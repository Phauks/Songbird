/**
 * In-app help for the problems hosts run into most (Trevor, 2026-12-03). Each page is short:
 * what is going on, then steps in the order most likely to fix it. The words are in
 * `messages/en.json`, picked by `HELP_WORDS` (src/lib/client/problem-words.ts); this file keeps
 * the order of the steps, their buttons and the sources. Problems link here through
 * `ProblemInfo.help` (problems.ts), so a failed song's "What can I do?" opens the right page.
 *
 * Steps that a button can do for the host carry an `action`; the admin screen turns them into
 * buttons. Everything else is words, because it happens outside Songbird.
 */
import type { HelpTopicId } from './problems.ts';

/** Things Songbird can do for the host from a help page. */
export type HelpAction =
	| 'retry-failed'
	| 'export-diagnostics'
	| 'test-mics'
	/** Opens Report a crash (src/lib/core/errors/report.ts). */
	| 'report-crash';

/** One step of a help page; its words are in HELP_WORDS (src/lib/client/problem-words.ts). */
export interface HelpStep {
	action?: HelpAction;
}

export interface HelpTopic {
	id: HelpTopicId;
	steps: HelpStep[];
	/** Where the facts in this page come from, for the docs; not shown on screen. */
	sources?: string[];
}

export const HELP: Record<HelpTopicId, HelpTopic> = {
	youtube: {
		id: 'youtube',
		steps: [{ action: 'retry-failed' }, {}, { action: 'export-diagnostics' }],
		sources: [
			'https://github.com/yt-dlp/yt-dlp/wiki/FAQ (bot check)',
			'relay/src/prep.ts: a song YouTube refuses is moved to a fresh rented machine once'
		]
	},
	'slow-prep': {
		id: 'slow-prep',
		steps: [{}, {}, {}],
		sources: ['vast-study/REPORT.md in the project files: machine start, download and separation times on rented GPUs']
	},
	'mic-not-heard': {
		id: 'mic-not-heard',
		steps: [
			{},
			{ action: 'test-mics' },
			{},
			{}
		],
		sources: [
			'https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia (secure contexts only)',
			'https://support.apple.com/guide/mac-help/control-access-to-the-microphone-on-mac-mchla1b1e1fe/mac',
			'https://support.microsoft.com/en-us/windows/turn-on-app-permissions-for-your-microphone-in-windows-94991183-f69d-b4cf-4679-c98ca45f577a'
		]
	},
	'guests-cant-join': {
		id: 'guests-cant-join',
		steps: [{}, {}, {}],
		sources: [
			'Every guest joins through the Songbird relay, where the room itself runs (Trevor, 2026-12-04; relay/README.md)',
			'Our own code: screens connect to the room again by themselves, and a code ends with its room (relay/src/room.ts)'
		]
	},
	'crash-recovery': {
		id: 'crash-recovery',
		steps: [
			{},
			{},
			{ action: 'report-crash' }
		],
		sources: ['Our own code: the room runs in the relay, saves each change and screens connect again by themselves (relay/src/room.ts, src/lib/client/room.svelte.ts)']
	},
	'disk-space': {
		id: 'disk-space',
		steps: [
			{ action: 'retry-failed' },
			{ action: 'export-diagnostics' }
		],
		sources: [
			'Our own arithmetic: the rented GPU sends seven Ogg Opus stems at 160 kbps (processor/src/opus_out.rs, src/lib/core/prep/gpu-jobs.ts STEM_KBPS), so 240 s x 20,000 bytes x 7 stems = about 34 MB',
			'Our own code: past its limit the room removes the songs prepared longest ago that are not on stage or queued (relay/src/room.ts songFilesLimit)'
		]
	}
};

export function helpTopic(id: HelpTopicId): HelpTopic {
	return HELP[id];
}

/**
 * The help buttons Songbird has in the browser; the other steps show as words only. Clearing old
 * songs is not offered: the room deletes the songs prepared longest ago by itself when its
 * storage fills (relay/src/song-files.ts).
 */
export const HELP_ACTIONS: readonly HelpAction[] = ['retry-failed', 'export-diagnostics', 'test-mics', 'report-crash'];

/**
 * Why the relay refused a help or problem call. The host screen words it
 * (src/lib/client/problem-words.ts); the server's own `error` text is only for its log.
 */
export const HELP_ERRORS = ['not-available', 'problem-gone', 'unknown-action'] as const;
export type HelpError = (typeof HELP_ERRORS)[number];

export function isHelpError(value: unknown): value is HelpError {
	return typeof value === 'string' && (HELP_ERRORS as readonly string[]).includes(value);
}
