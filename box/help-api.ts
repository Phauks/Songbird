/**
 * The host's Problems card, Help page and diagnostics export (docs/errors.md):
 *
 *   POST /api/problems {action, id}       dismiss, retry, or retry-failed
 *   GET  /api/help                        each helper program's state and the working help buttons
 *   GET  /api/diagnostics?names=1         the bundle the host can export
 *
 * All are host only.
 */
import { statfsSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { summarizeRoom, type DiagnosticsBundle } from '../src/lib/core/errors/diagnostics.ts';
import type { HelpAction } from '../src/lib/core/errors/help.ts';
import { describe, retryTarget } from '../src/lib/core/errors/problems.ts';
import { APP_VERSION, PROTOCOL_VERSION } from '../src/lib/core/updates/version.ts';
import { scrub, type ScrubList } from '../src/lib/core/errors/report.ts';
import { hostOnly, type Handler, type ServerConfig } from './config.ts';
import type { JoinAccess } from './join-access.ts';
import type { LiveRoom } from './live-room.ts';
import type { Log } from './log.ts';

export interface HelpApiOptions {
	config: ServerConfig;
	live: LiveRoom;
	join: JoinAccess;
	log: Log;
	isHost: (request: Request) => boolean;
}

export class HelpApi {
	/**
	 * "Try again" for a song's problem gets the song ready again. The room server sets this to
	 * song prep's retry (box/server.ts); without it song retries answer 409.
	 */
	songRetry: ((songId: string) => Promise<void>) | null = null;
	/**
	 * What to hide from the diagnostics file, since the host may attach it to a public GitHub issue
	 * (box/report-api.ts). Without it only the log's own redaction applies.
	 */
	scrubList: ((includeNames: boolean) => Promise<ScrubList>) | null = null;

	constructor(private readonly options: HelpApiOptions) {}

	readonly handle: Handler = async (request, url) => {
		const { isHost } = this.options;
		switch (url.pathname) {
			case '/api/problems': {
				if (request.method !== 'POST') return null;
				if (!isHost(request)) return hostOnly();
				const body = (await request.json().catch(() => ({}))) as { action?: string; id?: string };
				return this.problemAction(body.action, body.id);
			}
			case '/api/help':
				if (!isHost(request)) return hostOnly();
				return Response.json(this.status());
			case '/api/diagnostics': {
				if (!isHost(request)) return hostOnly();
				const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
				return Response.json(await this.diagnostics(url.searchParams.get('names') === '1'), {
					headers: { 'content-disposition': `attachment; filename="songbird-diagnostics-${stamp}.json"` }
				});
			}
		}
		return null;
	};

	/** Dismiss, Try again, or Try all failed songs again, from the admin Problems card and Help. */
	private problemAction(action: string | undefined, id: string | undefined): Response {
		const { live, join } = this.options;
		const retry = this.songRetry;
		if (action === 'retry-failed') {
			const songs = live.problems.filter((item) => item.songId && describe(item.code).retry !== 'none');
			if (!retry) return Response.json({ error: 'Songs cannot be retried yet.', reason: 'not-available' }, { status: 409 });
			for (const item of songs) {
				live.clearProblems({ id: item.id });
				void retry(item.songId!);
			}
			return Response.json({ retried: songs.length });
		}
		const problem = live.problems.find((item) => item.id === id);
		if (!problem) return Response.json({ error: 'That problem is already gone.', reason: 'problem-gone' }, { status: 404 });
		if (action === 'dismiss') {
			live.clearProblems({ id: problem.id });
			return Response.json({ ok: true });
		}
		if (action !== 'retry') return Response.json({ error: 'Unknown action.', reason: 'unknown-action' }, { status: 400 });
		switch (retryTarget(problem)) {
			case 'tunnel':
				live.clearProblems({ id: problem.id });
				join.retry();
				return Response.json({ ok: true });
			case 'song':
				if (!retry) return Response.json({ error: 'Songs cannot be retried yet.', reason: 'not-available' }, { status: 409 });
				live.clearProblems({ id: problem.id });
				void retry(problem.songId!);
				return Response.json({ ok: true });
			case 'clear':
				live.clearProblems({ id: problem.id });
				return Response.json({ ok: true });
		}
	}

	/** What the Help page shows: each helper program's state, and which help buttons work here. */
	private status() {
		const { live, join } = this.options;
		const actions: HelpAction[] = ['export-diagnostics', 'test-mics', 'restart-tunnel', 'report-crash'];
		if (this.songRetry) actions.push('retry-failed');
		return {
			helpers: [
				{ id: 'room', state: 'ready', detail: `Room ${live.room.code}` },
				{
					id: 'tunnel',
					state: join.current() ? 'ready' : join.wanted ? 'reconnecting' : 'off',
					detail: join.current() ?? ''
				}
			],
			actions
		};
	}

	/**
	 * The bundle the host can export from Help: versions, system, the room without names (unless
	 * asked), current problems and the redacted log. It is only made when the host asks, and it
	 * stays on this computer until they choose to share it. Keys, tokens, the user name in folder
	 * paths and (unless the host asks for them) singers' names are taken out of the log and the
	 * problems, as in a report (src/lib/core/errors/report.ts).
	 */
	private async diagnostics(includeNames: boolean): Promise<DiagnosticsBundle> {
		const { config, live, log } = this.options;
		const list = (await this.scrubList?.(includeNames).catch(() => null)) ?? null;
		const clean = (text: string) => (list ? scrub(text, list) : text);
		let freeDiskGb: number | null = null;
		try {
			const disk = statfsSync(config.dataDir);
			freeDiskGb = Math.round(((disk.bavail * disk.bsize) / 1e9) * 10) / 10;
		} catch {
			// Not every system reports it.
		}
		return {
			createdAt: new Date().toISOString(),
			app: { version: APP_VERSION, protocol: PROTOCOL_VERSION, mode: config.mode },
			system: { os: `${platform()} ${release()}`, arch: arch(), cpus: cpus().length, memoryGb: Math.round(totalmem() / 1e9), freeDiskGb },
			tools: {
				cloudflared: toolVersion(config.tools.cloudflared, ['--version'])
			},
			room: summarizeRoom(live.room, includeNames),
			problems: live.problems.map((problem) => ({
				...problem,
				...(problem.subject !== undefined ? { subject: clean(problem.subject) } : {}),
				...(problem.detail !== undefined ? { detail: clean(problem.detail) } : {})
			})),
			log: log.tail(500).map(clean)
		};
	}
}

export function toolVersion(bin: string, args: string[]): string {
	try {
		const result = Bun.spawnSync([bin, ...args], { stdout: 'pipe', stderr: 'pipe', timeout: 3000 });
		const text = (result.stdout.toString() || result.stderr.toString()).trim().split('\n')[0] ?? '';
		return result.success ? text : `not working (exit ${result.exitCode})`;
	} catch {
		return 'not found';
	}
}
