/**
 * Help's diagnostics export and Report a problem, for one room (docs/errors.md). They moved here
 * from the desktop room server when Songbird moved to the browser (Trevor, 2026-12-04: "Yes,
 * browser only"). The Problems card's buttons (/api/problems) are in src/room.ts.
 *
 *   GET  /api/diagnostics?names=1     the file the host can export
 *   GET  /api/report                  what a report can include: version and system, problems, log lines
 *   POST /api/report {input}          the finished report: the GitHub link, its text, how much fits
 *
 * All are host only. The relay builds the report, not the screen, so every word of it (the
 * host's too) is scrubbed with secrets only the relay knows: the host key, the rented GPU key,
 * the room code and its join address. Nothing is sent from here: the host screen opens the link,
 * and GitHub makes the issue only when the host presses Create there.
 *
 * The system in a report is the host's browser, read from the request's User-Agent header
 * (src/lib/core/errors/device-info.ts).
 */
import { summarizeRoom, type DiagnosticsBundle } from '../../src/lib/core/errors/diagnostics.ts';
import { describeUserAgent } from '../../src/lib/core/errors/device-info.ts';
import type { Problem } from '../../src/lib/core/errors/problems.ts';
import {
	buildReport,
	compactLogLine,
	issueLink,
	parseReportInput,
	REPORT_LOG_LINES,
	reportText,
	scrub,
	type ReportContext,
	type ScrubList
} from '../../src/lib/core/errors/report.ts';
import type { RoomState } from '../../src/lib/core/room/queue.ts';
import { APP_VERSION, PROTOCOL_VERSION } from '../../src/lib/core/updates/version.ts';
import { ROOM_LOG_LINES, type RoomLog } from './room-log.ts';

/** What the room gives the help desk for one request. */
export interface HelpRoom {
	isHost(): Promise<boolean>;
	room(): Promise<RoomState>;
	problems(): Promise<Problem[]>;
	log: RoomLog;
	/** Secret values the room knows: the rented GPU key, the room code, its join address. */
	secrets(): Promise<string[]>;
}

/** What POST /api/report answers (src/lib/client/report.ts). */
export interface ReportAnswer {
	url: string;
	text: string;
	logLines: number;
	logTotal: number;
	detailsCut: boolean;
}

const PATHS = new Set(['/api/diagnostics', '/api/report']);

export function isHelpPath(pathname: string): boolean {
	return PATHS.has(pathname);
}

export async function handleHelp(request: Request, url: URL, room: HelpRoom): Promise<Response> {
	const route = `${request.method} ${url.pathname}`;
	if (!['GET /api/diagnostics', 'GET /api/report', 'POST /api/report'].includes(route)) {
		return new Response('Method not allowed', { status: 405 });
	}
	if (!(await room.isHost())) return Response.json({ error: 'host-only' }, { status: 403 });
	const hostKey = request.headers.get('x-songbird-key') ?? '';
	const system = describeUserAgent(request.headers.get('user-agent'));

	if (route === 'GET /api/diagnostics') {
		const includeNames = url.searchParams.get('names') === '1';
		const list = await scrubList(room, hostKey, includeNames);
		const clean = (text: string) => scrub(text, list);
		const bundle: DiagnosticsBundle = {
			createdAt: new Date().toISOString(),
			app: { version: APP_VERSION, protocol: PROTOCOL_VERSION, mode: 'web' },
			system,
			room: summarizeRoom(await room.room(), includeNames),
			problems: (await room.problems()).map((problem) => ({
				...problem,
				...(problem.subject !== undefined ? { subject: clean(problem.subject) } : {}),
				...(problem.detail !== undefined ? { detail: clean(problem.detail) } : {})
			})),
			log: room.log.tail(ROOM_LOG_LINES).map(clean)
		};
		const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
		return Response.json(bundle, {
			headers: { 'content-disposition': `attachment; filename="songbird-diagnostics-${stamp}.json"`, 'cache-control': 'no-store' }
		});
	}

	const list = await scrubList(room, hostKey, false);
	const context: ReportContext = {
		app: { version: APP_VERSION, protocol: PROTOCOL_VERSION, mode: 'web' },
		system,
		problems: (await room.problems()).map(({ code, at, attempts }) => (attempts ? { code, at, attempts } : { code, at })),
		log: room.log.tail(REPORT_LOG_LINES).map((line) => scrub(compactLogLine(line), list))
	};
	if (request.method === 'GET') return Response.json(context, { headers: { 'cache-control': 'no-store' } });
	const report = buildReport(parseReportInput(await request.json().catch(() => ({}))), context, list);
	return Response.json({ ...issueLink(report), text: reportText(report) } satisfies ReportAnswer);
}

/** What to hide from a report or a diagnostics file. Singers' names too, unless the host asks for them. */
async function scrubList(room: HelpRoom, hostKey: string, includeNames: boolean): Promise<ScrubList> {
	const secrets = [hostKey, ...(await room.secrets().catch(() => []))].filter(Boolean);
	const names = includeNames ? [] : (summarizeRoom(await room.room(), true).singers ?? []);
	return { secrets, names };
}
