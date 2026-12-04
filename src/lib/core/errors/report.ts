/**
 * Reporting a problem or suggesting an idea from inside Songbird (Trevor, 2026-12-04: "add
 * ability to add crash reports/feature requests from within the app, even if that just points to
 * opening a github issue").
 *
 * Songbird sends nothing itself. It builds a link to a new GitHub issue on the Songbird
 * repository with the issue form's fields filled in, shows the host everything in it first, and
 * the host's browser opens it; the issue is only made when they press Create on GitHub.
 *
 * - The fields match the issue forms in .github/ISSUE_TEMPLATE (`id` of each field). GitHub fills
 *   an issue form's field from the query parameter named after its `id`
 *   (https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-githubs-form-schema#keys).
 * - Labels come from the forms, not the link: the `labels` parameter needs permission to label
 *   issues, and a link with a parameter the person may not use answers 404
 *   (https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query).
 * - A link longer than GitHub's limit answers 414 URI Too Long (same page). GitHub does not
 *   publish the limit; our own test on 2026-12-04 got 302 at 8,000 characters of body and 414 at
 *   8,500, so links stay under ISSUE_URL_LIMIT and the rest goes in the diagnostics file.
 *
 * Everything that goes in passes through `scrub`, which removes keys, tokens, the host key, the
 * rented GPU key, join addresses, the user name in folder paths and singers' names.
 */
import { redact } from './diagnostics.ts';
import type { DeviceInfo } from './device-info.ts';
import { PROBLEM_CODES, type ProblemCode } from './problems.ts';

/** The repository issues go to. */
export const REPORT_REPO = 'Phauks/Songbird';

/**
 * The longest link Songbird opens. GitHub answered 414 somewhere between 8,050 and 8,550
 * characters (our test, 2026-12-04), and a signed-out person's link is carried once more through
 * the sign-in page, so this keeps a wide margin. Our own choice.
 */
export const ISSUE_URL_LIMIT = 6000;

/** How many recent log lines a report offers. The diagnostics file has the last 500. */
export const REPORT_LOG_LINES = 40;

export type ReportKind = 'problem' | 'crash' | 'idea';

/** The issue form each kind opens (files in .github/ISSUE_TEMPLATE). */
export const REPORT_TEMPLATES: Record<ReportKind, string> = {
	problem: 'bug_report.yml',
	crash: 'crash_report.yml',
	idea: 'feature_request.yml'
};

/** What the relay gives the report panel (GET /api/report). Already scrubbed. */
export interface ReportContext {
	app: { version: string; protocol: number; mode: string };
	/** The host's browser and system (device-info.ts). */
	system: DeviceInfo;
	/** Problems showing now, newest first: code and when, no tool output. */
	problems: { code: ProblemCode; at: number; attempts?: number }[];
	/** Recent log lines, oldest first, one short line each (`compactLogLine`). */
	log: string[];
}

/** What the host chose in the report panel. */
export interface ReportInput {
	kind: ReportKind;
	title: string;
	/** What happened, or what the idea would help with. */
	details: string;
	include: { system: boolean; problems: boolean; log: boolean };
	/** The problem the report was started from (Report this crash). */
	problemCode?: ProblemCode;
}

const KINDS: readonly ReportKind[] = ['problem', 'crash', 'idea'];

/** Reads the report panel's choices, with safe defaults for anything missing or wrong. */
export function parseReportInput(body: unknown): ReportInput {
	const value = (body ?? {}) as Record<string, unknown>;
	const include = (value.include ?? {}) as Record<string, unknown>;
	const text = (field: unknown, max: number) => (typeof field === 'string' ? field.slice(0, max) : '');
	const kind = KINDS.includes(value.kind as ReportKind) ? (value.kind as ReportKind) : 'problem';
	const code = PROBLEM_CODES.includes(value.problemCode as ProblemCode) ? (value.problemCode as ProblemCode) : undefined;
	return {
		kind,
		title: text(value.title, 200),
		details: text(value.details, 20_000),
		include: { system: include.system !== false, problems: include.problems !== false, log: include.log !== false },
		problemCode: code
	};
}

/** The finished report: the issue form, its title and each field's text. */
export interface Report {
	kind: ReportKind;
	template: string;
	title: string;
	/** Field id (as in the issue form) to text, in the form's order. Empty fields are left out. */
	fields: [string, string][];
}

/** A link to open, and how much of the report it carries. */
export interface ReportLink {
	url: string;
	/** Log lines the link carries, the newest ones. */
	logLines: number;
	/** Log lines the report has; more than `logLines` means the diagnostics file should go too. */
	logTotal: number;
	/** True when the details had to be shortened to fit (only for very long text). */
	detailsCut: boolean;
}

/** Things `scrub` must hide that only the room server or the screen knows. */
export interface ScrubList {
	/** Secret values: keys, tokens, join addresses, the room code. */
	secrets?: readonly string[];
	/** People's names (singers), replaced by [singer]. */
	names?: readonly string[];
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Removes anything private from text that goes into a report. Our own rule set, on top of the
 * log's `redact`:
 * - known secret values (8 characters or more anywhere; shorter ones such as a room code only as
 *   a whole word);
 * - anything written as a key, token, secret or password, `Bearer` values, JSON web tokens
 *   (Cloudflare tunnel tokens are one), GitHub tokens, and long runs of hex digits such as API
 *   keys (Vast.ai keys are 64 hex digits);
 * - the user name in home folder paths on Windows, macOS and Linux;
 * - email addresses and singers' names.
 */
export function scrub(text: string, list: ScrubList = {}): string {
	// Bearer first: the log's rule would hide only the word "Bearer" and keep the token.
	let out = redact(text.replace(/\b(Bearer|Basic)\s+[^\s"',}]+/gi, '$1 [hidden]'));
	for (const secret of list.secrets ?? []) {
		if (!secret) continue;
		if (secret.length >= 8) out = out.split(secret).join('[hidden]');
		else if (secret.length >= 4) out = out.replace(new RegExp(`\\b${escape(secret)}\\b`, 'g'), '[hidden]');
	}
	out = out
		.replace(
			/((?:api[_-]?key|apikey|secret|password|passwd|access[_-]?token|refresh[_-]?token|tunnel[_-]?token|token)["']?\s*[:=]\s*["']?)(?!\[hidden\])[^"'\s,}&]+/gi,
			'$1[hidden]'
		)
		.replace(/\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+){0,2}/g, '[hidden]')
		.replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[hidden]')
		.replace(/\b[0-9a-f]{32,}\b/gi, '[hidden]')
		.replace(/([A-Za-z]:(?:\\\\|\\|\/)(?:Users|Documents and Settings)(?:\\\\|\\|\/))[^\\/"'\s]+/gi, '$1[you]')
		.replace(/(\/(?:Users|home)\/)[^/"'\s]+/g, '$1[you]')
		.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]');
	const names = [...new Set(list.names ?? [])].filter((name) => name.trim().length >= 2).sort((a, b) => b.length - a.length);
	for (const name of names) {
		out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name.trim())}(?![\\p{L}\\p{N}])`, 'giu'), '[singer]');
	}
	return out;
}

/**
 * One log line (JSON, from the room's log, relay/src/room-log.ts) as a short line for a report: time, level, area, message
 * and problem code. Tool output (`detail`) is left out; the diagnostics file keeps it.
 */
export function compactLogLine(line: string): string {
	try {
		const entry = JSON.parse(line) as { t?: string; level?: string; area?: string; msg?: string; code?: string };
		const time = typeof entry.t === 'string' && entry.t.length >= 19 ? entry.t.slice(11, 19) : (entry.t ?? '');
		const code = entry.code && !(entry.msg ?? '').startsWith(entry.code) ? ` [${entry.code}]` : '';
		return `${time} ${entry.level ?? ''} ${entry.area ?? ''}: ${entry.msg ?? ''}${code}`.trim();
	} catch {
		return line;
	}
}

/** "0.1.0 (protocol 1) · web · Chrome 131 · Windows". */
export function systemLine(context: ReportContext): string {
	const { app, system } = context;
	return `${app.version} (protocol ${app.protocol}) · ${app.mode} · ${system.browser} · ${system.os}`;
}

function problemLines(context: ReportContext): string {
	return context.problems
		.map((problem) => {
			const time = new Date(problem.at).toISOString().slice(11, 19);
			return `- ${problem.code} (${time}${problem.attempts && problem.attempts > 1 ? `, ${problem.attempts} tries` : ''})`;
		})
		.join('\n');
}

/**
 * Puts the report together. The host's own words are scrubbed with the same list as the rest,
 * since people paste error messages that can hold a key.
 */
export function buildReport(input: ReportInput, context: ReportContext, list: ScrubList = {}): Report {
	const title = scrub(input.title.trim(), list).slice(0, 200);
	const details = scrub(input.details.trim(), list);
	const fields: [string, string][] = [];
	const add = (id: string, text: string) => {
		if (text) fields.push([id, text]);
	};
	if (input.kind === 'idea') {
		add('why', details);
		if (input.include.system) add('version', systemLine(context));
	} else {
		add('what-happened', details);
		if (input.include.system) add('version', systemLine(context));
		const codes = input.problemCode ? `Reported from: ${input.problemCode}\n` : '';
		if (input.include.problems) add('problems', (codes + problemLines(context)).trim());
		else if (codes) add('problems', codes.trim());
		if (input.include.log) add('log', context.log.slice(-REPORT_LOG_LINES).map((line) => scrub(line, list)).join('\n'));
	}
	return { kind: input.kind, template: REPORT_TEMPLATES[input.kind], title, fields };
}

/** The new-issue link for a report, with the newest log lines that fit under `limit`. */
export function issueLink(report: Report, limit = ISSUE_URL_LIMIT): ReportLink {
	const logText = report.fields.find(([id]) => id === 'log')?.[1] ?? '';
	const logAll = logText ? logText.split('\n') : [];
	const make = (fields: [string, string][]) => {
		const params = new URLSearchParams({ template: report.template });
		if (report.title) params.set('title', report.title);
		for (const [id, text] of fields) params.set(id, text);
		return `https://github.com/${REPORT_REPO}/issues/new?${params.toString()}`;
	};
	const withLog = (fields: [string, string][], lines: string[]) =>
		fields.flatMap(([id, text]): [string, string][] => (id !== 'log' ? [[id, text]] : lines.length ? [[id, lines.join('\n')]] : []));

	for (let keep = logAll.length; keep >= 0; keep--) {
		const lines = logAll.slice(logAll.length - keep);
		const url = make(withLog(report.fields, lines));
		if (url.length <= limit) return { url, logLines: keep, logTotal: logAll.length, detailsCut: false };
	}
	// Even without the log it is too long: shorten the longest field from the end.
	const fields = withLog(report.fields, []);
	const longest = fields.reduce((best, field, index) => (field[1].length > fields[best][1].length ? index : best), 0);
	let text = fields[longest]?.[1] ?? '';
	while (text.length > 0) {
		text = text.slice(0, Math.max(0, Math.floor(text.length * 0.9) - 1));
		const trial = fields.map((field, index): [string, string] => (index === longest ? [field[0], `${text}…`] : field));
		const url = make(trial);
		if (url.length <= limit) return { url, logLines: 0, logTotal: logAll.length, detailsCut: true };
	}
	return { url: make([]), logLines: 0, logTotal: logAll.length, detailsCut: true };
}

/** Headings for the text version, matching the issue forms' labels. */
const HEADINGS: Record<string, string> = {
	'what-happened': 'What happened',
	why: 'What would it help with',
	version: 'Songbird version and system',
	problems: 'Problems showing',
	log: 'Recent log lines'
};

/**
 * The whole report as Markdown, for the preview and for Copy text (for someone without a GitHub
 * account, or to paste into an issue by hand). It always has every log line chosen.
 */
export function reportText(report: Report): string {
	const parts = [`# ${report.title}`];
	for (const [id, text] of report.fields) {
		const body = id === 'log' ? '```\n' + text + '\n```' : text;
		parts.push(`### ${HEADINGS[id] ?? id}\n${body}`);
	}
	return parts.join('\n\n');
}

/** Codes that come from something stopping, where "Report this crash" shows. */
export const CRASH_CODES: readonly ProblemCode[] = ['server-restarted', 'tool-crashed', 'tool-restarted', 'room-restored', 'room-reset'];

export function isCrash(code: ProblemCode): boolean {
	return CRASH_CODES.includes(code);
}
