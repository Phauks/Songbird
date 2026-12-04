/**
 * Report a problem, Report this crash and Suggest an idea (src/lib/core/errors/report.ts, docs/errors.md):
 *
 *   GET  /api/report            what a report can include: version and system, problems, log lines
 *   POST /api/report {input}    the finished report: the GitHub link, its text, how much fits
 *
 * Both are host only. The room server builds the report, not the screen, so every word of it
 * (the host's too) is scrubbed with the secrets only this process knows: the host key, the rented
 * GPU key, the tunnel token, the room code and join address. Nothing is sent from here: the
 * admin screen opens the link in the browser, and GitHub makes the issue only when the host
 * presses Create there.
 */
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { summarizeRoom } from '../src/lib/core/errors/diagnostics.ts';
import { PROBLEM_CODES, type ProblemCode } from '../src/lib/core/errors/problems.ts';
import {
	buildReport,
	compactLogLine,
	issueLink,
	REPORT_LOG_LINES,
	reportText,
	scrub,
	type ReportContext,
	type ReportInput,
	type ReportKind,
	type ScrubList
} from '../src/lib/core/errors/report.ts';
import { APP_VERSION, PROTOCOL_VERSION } from '../src/lib/core/updates/version.ts';
import { hostOnly, type Handler, type ServerConfig } from './config.ts';
import type { LiveRoom } from './live-room.ts';
import type { Log } from './log.ts';

export interface ReportApiOptions {
	config: ServerConfig;
	live: LiveRoom;
	log: Log;
	isHost: (request: Request) => boolean;
	/**
	 * Secret values this process holds besides the host key: provider API keys from the keychain,
	 * the named tunnel's token, secrets from the environment. The room server gathers them.
	 */
	secrets: () => Promise<string[]>;
}

/** What POST /api/report answers. */
export interface ReportAnswer {
	url: string;
	text: string;
	logLines: number;
	logTotal: number;
	detailsCut: boolean;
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

export class ReportApi {
	constructor(private readonly options: ReportApiOptions) {}

	readonly handle: Handler = async (request, url) => {
		if (url.pathname !== '/api/report') return null;
		if (request.method !== 'GET' && request.method !== 'POST') return null;
		if (!this.options.isHost(request)) return hostOnly();
		const list = await this.scrubList(false);
		const context = this.context(list);
		if (request.method === 'GET') return Response.json(context);
		const input = parseReportInput(await request.json().catch(() => ({})));
		const report = buildReport(input, context, list);
		const link = issueLink(report);
		return Response.json({ ...link, text: reportText(report) } satisfies ReportAnswer);
	};

	/**
	 * What to hide from a report or a diagnostics file: every secret this process knows, and
	 * singers' names unless the host chose to include them (diagnostics only).
	 */
	async scrubList(includeNames: boolean): Promise<ScrubList> {
		const { config, live } = this.options;
		const secrets = [config.hostKey, live.room.code, live.room.join.remote ?? '', ...(await this.options.secrets().catch(() => []))];
		const names = includeNames ? [] : (summarizeRoom(live.room, true).singers ?? []);
		return { secrets: secrets.filter(Boolean), names };
	}

	/** Version, system, the problems showing now and the last log lines, all scrubbed. */
	context(list: ScrubList): ReportContext {
		const { config, live, log } = this.options;
		return {
			app: { version: APP_VERSION, protocol: PROTOCOL_VERSION, mode: config.mode },
			system: { os: `${platform()} ${release()}`, arch: arch(), cpus: cpus().length, memoryGb: Math.round(totalmem() / 1e9) },
			problems: live.problems.map(({ code, at, attempts }) => (attempts ? { code, at, attempts } : { code, at })),
			log: log.tail(REPORT_LOG_LINES).map((line) => scrub(compactLogLine(line), list))
		};
	}
}
