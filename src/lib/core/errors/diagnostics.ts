/**
 * The local log and the diagnostics bundle (Trevor, 2026-12-03: unified error reporting). Logs
 * stay on the host computer: Songbird sends no telemetry. The host can export a bundle and
 * choose to share it. These are the pure parts; box/log.ts writes the files.
 */
import { describe, type Problem } from './problems.ts';
import type { RoomState } from '../room/queue.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
	/** ISO time. */
	t: string;
	level: LogLevel;
	/** Which part wrote it: "room", "prep", "yt-dlp", "processor", "tunnel", "app". */
	area: string;
	msg: string;
	/** A problem code, when the entry records a problem. */
	code?: string;
	songId?: string;
	detail?: string;
}

/** Longest detail kept per entry; tool output beyond this is cut from the front. */
export const MAX_DETAIL = 4000;

/**
 * Removes secrets from text before it reaches a log or a bundle: the host key, any `key=` value
 * in an address, and anything that looks like a cookie or token header. Our own rule set.
 */
export function redact(text: string, secrets: readonly string[] = []): string {
	let out = text
		.replace(/([#?&]key=)[^&\s"']+/gi, '$1[hidden]')
		.replace(/(x-songbird-key["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, '$1[hidden]')
		.replace(/((?:cookie|authorization|token)["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, '$1[hidden]');
	for (const secret of secrets) if (secret.length >= 8) out = out.split(secret).join('[host key]');
	return out;
}

/** One line of the JSON-lines log. */
export function logLine(entry: LogEntry, secrets: readonly string[] = []): string {
	const clean: LogEntry = { ...entry, msg: redact(entry.msg, secrets) };
	if (entry.detail !== undefined) clean.detail = redact(entry.detail.slice(-MAX_DETAIL), secrets);
	return JSON.stringify(clean);
}

/**
 * A log entry for a problem, so every failure lands in the log the same way. The log keeps the
 * code and subject rather than a sentence: the words belong to each screen and its language.
 */
export function problemEntry(problem: Problem, area: string): LogEntry {
	const info = describe(problem.code);
	return {
		t: new Date(problem.at).toISOString(),
		level: info.severity === 'error' ? 'error' : info.severity === 'warning' ? 'warn' : 'info',
		area,
		msg: problem.subject ? `${problem.code}: ${problem.subject}` : problem.code,
		code: problem.code,
		songId: problem.songId,
		detail: problem.detail
	};
}

/** What a diagnostics bundle holds. Everything is plain JSON so the host can read it first. */
export interface DiagnosticsBundle {
	createdAt: string;
	app: { version: string; protocol: number; mode: string };
	system: { os: string; arch: string; cpus: number; memoryGb: number; freeDiskGb: number | null };
	/** Versions of yt-dlp, the processor, audio.cpp and cloudflared, or why they could not be read. */
	tools: Record<string, string>;
	room: RoomSummary;
	problems: Problem[];
	/** The last log lines, newest last, already redacted. */
	log: string[];
}

/** The room without people's names unless the host chooses to include them. */
export interface RoomSummary {
	queueLength: number;
	historyLength: number;
	nowPlaying: { songId: string; title: string; artist: string } | null;
	playing: 'none' | 'playing' | 'paused';
	mics: { id: string; kind: string; assigned: boolean; delay: number | null }[];
	display: RoomState['display'];
	mix: RoomState['mix'];
	singers?: string[];
}

export function summarizeRoom(state: RoomState, includeNames = false): RoomSummary {
	const summary: RoomSummary = {
		queueLength: state.queue.length,
		historyLength: state.history.length,
		nowPlaying: state.nowPlaying
			? { songId: state.nowPlaying.song.id, title: state.nowPlaying.song.title, artist: state.nowPlaying.song.artist }
			: null,
		playing: !state.playback ? 'none' : state.playback.pausedAt === null ? 'playing' : 'paused',
		mics: state.mics.map((mic) => ({ id: mic.id, kind: mic.kind, assigned: mic.singer !== null, delay: mic.delay })),
		display: state.display,
		mix: state.mix
	};
	if (includeNames) {
		const names = new Set<string>();
		for (const entry of [state.nowPlaying, ...state.queue, ...state.history]) {
			if (!entry) continue;
			names.add(entry.singer);
			for (const partner of entry.partners ?? []) names.add(partner);
		}
		summary.singers = [...names];
	}
	return summary;
}

/** Log files rotate at this size; two old files are kept. Our own choice, about a week of nights. */
export const LOG_ROTATE_BYTES = 2_000_000;
export const LOG_FILES_KEPT = 3;
