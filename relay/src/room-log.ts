/**
 * The room's log: what song prep, the rented machines and the room's problems did, newest last,
 * for the host's diagnostics file and a report's recent lines (src/help.ts). Songbird sends no
 * telemetry: the log is kept only in the room's own storage and is deleted with the room
 * (`deleteAll` in src/room.ts), so it lasts as long as the room's song files.
 *
 * Lines are the same JSON lines the desktop log wrote (`logLine` in
 * src/lib/core/errors/diagnostics.ts), with secrets redacted as they are written. Only the last
 * `ROOM_LOG_LINES` are kept (our own choice: the diagnostics file shows 500).
 */
import { logLine, problemEntry, type LogEntry, type LogLevel } from '../../src/lib/core/errors/diagnostics.ts';
import type { Problem } from '../../src/lib/core/errors/problems.ts';

export const ROOM_LOG_LINES = 500;

export class RoomLog {
	constructor(private readonly sql: SqlStorage) {}

	/** Adds a line. `detail` may be any value; it is kept as JSON text. */
	add(level: LogLevel, area: string, msg: string, detail?: unknown): void {
		const entry: LogEntry = { t: new Date().toISOString(), level, area, msg };
		if (detail !== undefined) entry.detail = typeof detail === 'string' ? detail : JSON.stringify(detail);
		this.write(entry);
	}

	/** A problem, as the desktop log noted every one. */
	problem(problem: Problem, area: string): void {
		this.write(problemEntry(problem, area));
	}

	/** The last `count` lines, oldest first. */
	tail(count: number): string[] {
		this.ready();
		const rows = this.sql.exec<{ line: string }>('SELECT line FROM room_log ORDER BY id DESC LIMIT ?', count).toArray();
		return rows.map((row) => row.line).reverse();
	}

	private write(entry: LogEntry): void {
		this.ready();
		this.sql.exec('INSERT INTO room_log (line) VALUES (?)', logLine(entry));
		this.sql.exec('DELETE FROM room_log WHERE id <= (SELECT MAX(id) FROM room_log) - ?', ROOM_LOG_LINES);
	}

	/** The table is made again after the room's storage is deleted for a new room. */
	private ready(): void {
		this.sql.exec('CREATE TABLE IF NOT EXISTS room_log (id INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL)');
	}
}
