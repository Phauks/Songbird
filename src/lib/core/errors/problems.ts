/**
 * One error model for all of Songbird (Trevor, 2026-12-03: "unified error reporting and help").
 *
 * A Problem is a code plus a little context. How it behaves (whether there is a Try again button,
 * which screens show it, which help page explains it) comes from the code through `describe`. The
 * words come from the code too, on each screen in its own language (`wordsFor` in
 * src/lib/client/problem-words.ts), so the admin screen, the TV and phones always word a problem
 * the same way. Raw tool output stays in `detail`, which only the host's log and diagnostics see.
 */

/** Which screen a problem shows on. */
export type Audience = 'admin' | 'stage' | 'guest';

/**
 * - error: something people asked for will not happen until someone acts.
 * - warning: it still works, but worse (for example a song plays without lyrics).
 * - info: Songbird fixed something by itself and says so once.
 */
export type Severity = 'error' | 'warning' | 'info';

/**
 * How it can be retried:
 * - auto: Songbird tries again by itself, with growing waits (see `retryDelay`).
 * - button: the host can press Try again.
 * - none: retrying the same thing will not help; the fix is somewhere else.
 */
export type RetryKind = 'auto' | 'button' | 'none';

export const PROBLEM_CODES = [
	// Getting a song ready (the prep pipeline)
	'youtube-blocked',
	'ytdlp-outdated',
	'no-recording',
	'download-failed',
	'separator-missing',
	'separation-failed',
	'disk-full',
	'melody-failed',
	'lyrics-missing',
	'prep-slow',
	// Helpers Songbird runs
	'tool-crashed',
	'tool-restarted',
	// Search and the room
	'search-down',
	'room-restored',
	'room-reset',
	'server-restarted',
	// Joining and mics
	'relay-failed',
	'relay-changed',
	'mic-silent',
	'mic-blocked',
	'unknown'
] as const;

export type ProblemCode = (typeof PROBLEM_CODES)[number];

/** One thing that went wrong (or that Songbird fixed by itself). */
export interface Problem {
	/** Stable per occurrence, so a screen can dismiss it and the log can refer to it. */
	id: string;
	code: ProblemCode;
	/** When it happened, in milliseconds since 1970 (server clock). */
	at: number;
	/** The queued song it is about, when it is about one. */
	songId?: string;
	/** Short words to fill in the message, such as the song title or the mic name. */
	subject?: string;
	/** Raw tool output or an exception message. Host only: never sent to the stage or phones. */
	detail?: string;
	/** How many times it has been tried so far. */
	attempts?: number;
	/**
	 * A code for the cause behind it, when the screen words it differently by cause: for
	 * `separator-missing`, the rented GPU's problem (`GpuProblem` in src/lib/core/prep/rented-gpu.ts).
	 */
	cause?: string;
}

/** The fixed wording and behaviour of each code. */
export interface ProblemInfo {
	severity: Severity;
	retry: RetryKind;
	/** The screens it shows on. Admin sees everything the stage and phones see. */
	audiences: readonly Audience[];
	/** The help page that explains it (help.ts), if any. */
	help?: HelpTopicId;
	/**
	 * One cause for every song it names, so the host screen shows one alert for all of them
	 * rather than one each (src/lib/core/errors/alerts.ts).
	 */
	shared?: boolean;
}

/** Help pages (the text lives in help.ts). Kept here so describe() and help.ts agree. */
export const HELP_TOPICS = ['youtube', 'slow-prep', 'mic-not-heard', 'guests-cant-join', 'crash-recovery', 'disk-space'] as const;
export type HelpTopicId = (typeof HELP_TOPICS)[number];

const PROBLEMS: Record<ProblemCode, ProblemInfo> = {
	'youtube-blocked': {
		severity: 'error',
		retry: 'button',
		audiences: ['admin'],
		help: 'youtube'
	},
	'ytdlp-outdated': {
		severity: 'error',
		retry: 'button',
		audiences: ['admin'],
		help: 'youtube'
	},
	'no-recording': {
		severity: 'error',
		retry: 'none',
		audiences: ['admin']
	},
	'download-failed': {
		severity: 'error',
		retry: 'auto',
		audiences: ['admin'],
		help: 'youtube'
	},
	'separator-missing': {
		severity: 'error',
		retry: 'button',
		audiences: ['admin'],
		help: 'slow-prep',
		shared: true
	},
	'separation-failed': {
		severity: 'error',
		retry: 'button',
		audiences: ['admin'],
		help: 'slow-prep'
	},
	'disk-full': {
		severity: 'error',
		retry: 'button',
		audiences: ['admin'],
		help: 'disk-space'
	},
	'melody-failed': {
		severity: 'warning',
		retry: 'button',
		audiences: ['admin']
	},
	'lyrics-missing': {
		severity: 'warning',
		retry: 'button',
		audiences: ['admin']
	},
	'prep-slow': {
		severity: 'info',
		retry: 'none',
		audiences: ['admin', 'stage'],
		help: 'slow-prep',
	},
	'tool-crashed': {
		severity: 'error',
		retry: 'auto',
		audiences: ['admin'],
		help: 'crash-recovery'
	},
	'tool-restarted': {
		severity: 'info',
		retry: 'none',
		audiences: ['admin'],
		help: 'crash-recovery'
	},
	'search-down': {
		severity: 'warning',
		retry: 'auto',
		audiences: ['admin', 'guest'],
	},
	'room-restored': {
		severity: 'info',
		retry: 'none',
		audiences: ['admin'],
		help: 'crash-recovery'
	},
	'room-reset': {
		severity: 'warning',
		retry: 'none',
		audiences: ['admin'],
		help: 'crash-recovery'
	},
	'server-restarted': {
		severity: 'info',
		retry: 'none',
		audiences: ['admin'],
		help: 'crash-recovery'
	},
	'relay-failed': {
		severity: 'error',
		retry: 'button',
		audiences: ['admin'],
		help: 'guests-cant-join'
	},
	'relay-changed': {
		severity: 'info',
		retry: 'none',
		audiences: ['admin'],
		help: 'guests-cant-join'
	},
	'mic-silent': {
		severity: 'warning',
		retry: 'none',
		audiences: ['admin'],
		help: 'mic-not-heard'
	},
	'mic-blocked': {
		severity: 'error',
		retry: 'button',
		audiences: ['admin', 'guest'],
		help: 'mic-not-heard',
	},
	unknown: {
		severity: 'error',
		retry: 'button',
		audiences: ['admin']
	}
};

export function isProblemCode(value: unknown): value is ProblemCode {
	return typeof value === 'string' && (PROBLEM_CODES as readonly string[]).includes(value);
}

export function describe(code: ProblemCode): ProblemInfo {
	return PROBLEMS[code] ?? PROBLEMS.unknown;
}

/**
 * What may leave the host: phones and the stage get the problem without `detail`, and only the
 * ones meant for them.
 */
export function forAudience(problems: readonly Problem[], audience: Audience): Problem[] {
	return problems
		.filter((problem) => describe(problem.code).audiences.includes(audience))
		.map((problem) => (audience === 'admin' ? problem : withoutDetail(problem)));
}

function withoutDetail(problem: Problem): Problem {
	const { detail: _detail, ...rest } = problem;
	return rest;
}

/** Auto retries: 5 s, 15 s, 45 s, then every 2 minutes, up to MAX_AUTO_ATTEMPTS. Our own choice. */
export const MAX_AUTO_ATTEMPTS = 6;

/** How long to wait before the next automatic try, or null to stop and leave it to the host. */
export function retryDelay(problem: Pick<Problem, 'code' | 'attempts'>): number | null {
	if (describe(problem.code).retry !== 'auto') return null;
	const attempts = problem.attempts ?? 1;
	if (attempts >= MAX_AUTO_ATTEMPTS) return null;
	return Math.min(5_000 * 3 ** (attempts - 1), 120_000);
}

/** The helpers Songbird runs as separate programs. */
export type Tool = 'yt-dlp' | 'processor' | 'lyrics';

/**
 * Turns a helper program's failure into a code, from its exit code and the end of what it
 * printed. Patterns are yt-dlp's and the OS's own messages:
 * - "Sign in to confirm you're not a bot" is YouTube's bot check; it also suggests cookies
 *   (https://github.com/yt-dlp/yt-dlp/wiki/FAQ). HTTP 403 and "Requested format is not
 *   available" after a YouTube change are fixed by updating yt-dlp
 *   (https://github.com/yt-dlp/yt-dlp/releases), as is a missing JavaScript runtime.
 * - ENOSPC / "No space left on device" is the POSIX out-of-space error; Windows says
 *   "There is not enough space on the disk".
 */
export function classifyToolFailure(tool: Tool, exitCode: number | null, output: string): ProblemCode {
	const text = output.slice(-4000);
	if (/ENOSPC|No space left on device|not enough space on the disk/i.test(text)) return 'disk-full';
	if (tool === 'yt-dlp' || /yt-dlp|youtube/i.test(text)) {
		if (/confirm you(?:'|’)?re not a bot|Sign in to confirm|HTTP Error 429|Too Many Requests/i.test(text))
			return 'youtube-blocked';
		if (
			/HTTP Error 403|Requested format is not available|No supported JavaScript runtime|nsig extraction failed|Unable to extract|please report this issue|update to the latest version|yt-dlp -U/i.test(
				text
			)
		)
			return 'ytdlp-outdated';
		if (/Video unavailable|This video is (?:private|not available)|No video formats found|no matching recording|no candidates/i.test(text))
			return 'no-recording';
		if (/timed out|Connection reset|Temporary failure in name resolution|Network is unreachable|getaddrinfo|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(text))
			return 'download-failed';
		if (tool === 'yt-dlp') return exitCode === null ? 'tool-crashed' : 'download-failed';
	}
	if (tool === 'processor') {
		if (/audiocpp_cli.*(?:not found|No such file)|model file .*(?:missing|not found)|hash mismatch/i.test(text))
			return 'separator-missing';
		if (exitCode === null) return 'tool-crashed';
		return 'separation-failed';
	}
	if (tool === 'lyrics') return 'lyrics-missing';
	return exitCode === null ? 'tool-crashed' : 'unknown';
}

/** Problems a room can list at once; older info ones drop off first. */
export const MAX_PROBLEMS = 30;

/**
 * Adds a problem to the room's list. A problem with the same code and song replaces the old one
 * (keeping a count of attempts), so a song that fails three times shows once.
 */
export function addProblem(list: readonly Problem[], problem: Problem): Problem[] {
	const same = (other: Problem) => other.code === problem.code && other.songId === problem.songId && other.subject === problem.subject;
	const previous = list.find(same);
	const merged: Problem = previous
		? { ...problem, id: previous.id, attempts: problem.attempts ?? (previous.attempts ?? 1) + 1 }
		: problem;
	const rest = list.filter((other) => !same(other));
	const next = [merged, ...rest];
	while (next.length > MAX_PROBLEMS) {
		const oldestInfo = next.findLastIndex((item) => describe(item.code).severity === 'info');
		next.splice(oldestInfo === -1 ? next.length - 1 : oldestInfo, 1);
	}
	return next;
}

/** Clears the problems about a song, for example when it finally gets ready or leaves the queue. */
export function clearProblems(list: readonly Problem[], match: { songId?: string; code?: ProblemCode; id?: string }): Problem[] {
	return list.filter(
		(problem) =>
			!(
				(match.id === undefined || problem.id === match.id) &&
				(match.songId === undefined || problem.songId === match.songId) &&
				(match.code === undefined || problem.code === match.code)
			)
	);
}

/** Checks a problem that came over the wire or from a saved file; keeps only known fields. */
export function parseProblem(value: unknown): Problem | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	if (typeof input.id !== 'string' || input.id.length === 0 || input.id.length > 64) return null;
	if (!isProblemCode(input.code)) return null;
	if (typeof input.at !== 'number' || !Number.isFinite(input.at)) return null;
	const problem: Problem = { id: input.id, code: input.code, at: input.at };
	if (typeof input.songId === 'string' && input.songId.length <= 128) problem.songId = input.songId;
	if (typeof input.subject === 'string') problem.subject = input.subject.slice(0, 200);
	if (typeof input.detail === 'string') problem.detail = input.detail.slice(-2000);
	if (typeof input.attempts === 'number' && Number.isInteger(input.attempts) && input.attempts > 0) problem.attempts = input.attempts;
	if (typeof input.cause === 'string' && /^[a-z-]{1,32}$/.test(input.cause)) problem.cause = input.cause;
	return problem;
}

/** What "Try again" on a problem does: get its song ready again, connect to the relay again, or just clear it. */
export function retryTarget(problem: Pick<Problem, 'code' | 'songId'>): 'song' | 'relay' | 'clear' {
	if (problem.code === 'relay-failed') return 'relay';
	if (problem.songId) return 'song';
	return 'clear';
}

/** How many problems still need the host, for the admin banner. Info and warnings do not count. */
export function needsHost(problems: readonly Problem[]): Problem[] {
	return problems.filter((problem) => describe(problem.code).severity === 'error');
}
