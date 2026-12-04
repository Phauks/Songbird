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
	| 'restart-tunnel'
	| 'clear-old-songs'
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
			'box/prep.ts: a song YouTube refuses is moved to a fresh rented machine once'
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
		steps: [
			{},
			{},
			{ action: 'restart-tunnel' },
			{}
		],
		sources: [
			'https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/ (Quick Tunnel addresses change each start)',
			'Client isolation on guest Wi-Fi: our own understanding of common routers, not checked per model'
		]
	},
	'fixed-address': {
		id: 'fixed-address',
		steps: [{}, {}, {}, {}, {}],
		sources: [
			'https://developers.cloudflare.com/tunnel/get-started/ (a named tunnel needs a Cloudflare account and a domain on Cloudflare)',
			'https://www.cloudflare.com/products/registrar/ (domains at cost)',
			'https://web.dev/articles/install-criteria (installing needs https)',
			'box/remote-access.ts tunnelSettings (remote-access.json) and box/server.ts serve (port fallback): our own code'
		]
	},
	'crash-recovery': {
		id: 'crash-recovery',
		steps: [
			{},
			{},
			{ action: 'report-crash' }
		]
	},
	'disk-space': {
		id: 'disk-space',
		steps: [
			{ action: 'clear-old-songs' },
			{ action: 'retry-failed' }
		],
		sources: [
			'Our own arithmetic: the processor writes four 32-bit float stereo WAV stems at 44.1 kHz (processor/src/audio.rs write_wav), so 240 s x 44100 x 2 channels x 4 bytes x 4 stems = about 340 MB'
		]
	}
};

export function helpTopic(id: HelpTopicId): HelpTopic {
	return HELP[id];
}

/**
 * Why the room server refused a help or problem call. The host screen words it
 * (src/lib/client/problem-words.ts); the server's own `error` text is only for its log.
 */
export const HELP_ERRORS = ['not-available', 'update-failed', 'problem-gone', 'unknown-action'] as const;
export type HelpError = (typeof HELP_ERRORS)[number];

export function isHelpError(value: unknown): value is HelpError {
	return typeof value === 'string' && (HELP_ERRORS as readonly string[]).includes(value);
}
