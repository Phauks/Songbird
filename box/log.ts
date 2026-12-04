/**
 * Songbird's local log: JSON lines in <data>/logs/songbird.log, rotated at LOG_ROTATE_BYTES with
 * LOG_FILES_KEPT files kept. Nothing is sent anywhere (no telemetry); the host can export a
 * diagnostics bundle from it (see diagnostics in box/server.ts). Secrets are removed before a
 * line is written (redact in src/lib/core/errors/diagnostics.ts).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_FILES_KEPT, LOG_ROTATE_BYTES, logLine, problemEntry, type LogEntry, type LogLevel } from '../src/lib/core/errors/diagnostics.ts';
import type { Problem } from '../src/lib/core/errors/problems.ts';

export class Log {
	readonly file: string;
	#secrets: string[];

	constructor(
		readonly dir: string,
		secrets: string[] = [],
		private readonly echo = true
	) {
		this.file = join(dir, 'songbird.log');
		this.#secrets = secrets;
	}

	write(level: LogLevel, area: string, msg: string, extra: Partial<LogEntry> = {}) {
		this.entry({ t: new Date().toISOString(), level, area, msg, ...extra });
	}

	info(area: string, msg: string, extra?: Partial<LogEntry>) {
		this.write('info', area, msg, extra);
	}

	warn(area: string, msg: string, extra?: Partial<LogEntry>) {
		this.write('warn', area, msg, extra);
	}

	error(area: string, msg: string, extra?: Partial<LogEntry>) {
		this.write('error', area, msg, extra);
	}

	/** Every problem goes through here, so the log and the screens agree. */
	problem(problem: Problem, area: string) {
		this.entry(problemEntry(problem, area));
	}

	entry(entry: LogEntry) {
		const line = logLine(entry, this.#secrets);
		if (this.echo && entry.level !== 'debug') (entry.level === 'error' ? console.error : console.log)(`[${entry.area}] ${JSON.parse(line).msg}`);
		try {
			mkdirSync(this.dir, { recursive: true });
			this.#rotate();
			appendFileSync(this.file, line + '\n');
		} catch {
			// A log that cannot be written must never stop the room.
		}
	}

	/** The last `lines` lines across the current and rotated files, oldest first. */
	tail(lines = 500): string[] {
		const out: string[] = [];
		for (let index = 0; index < LOG_FILES_KEPT && out.length < lines; index++) {
			const file = index === 0 ? this.file : `${this.file}.${index}`;
			if (!existsSync(file)) continue;
			const text = readFileSync(file, 'utf8').trimEnd();
			if (!text) continue;
			out.unshift(...text.split('\n').slice(-(lines - out.length)));
		}
		return out;
	}

	#rotate() {
		if (!existsSync(this.file) || statSync(this.file).size < LOG_ROTATE_BYTES) return;
		const oldest = `${this.file}.${LOG_FILES_KEPT - 1}`;
		if (existsSync(oldest)) rmSync(oldest);
		for (let index = LOG_FILES_KEPT - 2; index >= 1; index--) {
			const from = `${this.file}.${index}`;
			if (existsSync(from)) renameSync(from, `${this.file}.${index + 1}`);
		}
		renameSync(this.file, `${this.file}.1`);
	}
}
