/**
 * Saving and loading the room so a crash or restart resumes where it left off (Trevor,
 * 2026-12-03). Rules are in src/lib/core/errors/recovery.ts; this file only touches the disk.
 *
 * - Saves are atomic: write room.json.tmp, flush it to disk, keep the old room.json as
 *   room.prev.json, then rename the new file into place. A crash at any point leaves either the
 *   old or the new room readable (the usual write, fsync, rename pattern; rename within one
 *   folder replaces the target in one step on POSIX, https://pubs.opengroup.org/onlinepubs/9699919799/functions/rename.html).
 * - running.json is written at start and removed on a clean stop. If it is still there at the
 *   next start, the last run crashed, and the song on stage comes back paused.
 * - A room file that cannot be read is kept as room.damaged-<time>.json for diagnostics.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { chooseSavedRoom, type LoadedRoom } from '../src/lib/core/errors/recovery.ts';
import type { RoomState } from '../src/lib/core/room/queue.ts';

export class RoomFile {
	readonly main: string;
	readonly backup: string;
	readonly marker: string;

	constructor(readonly dir: string) {
		this.main = join(dir, 'room.json');
		this.backup = join(dir, 'room.prev.json');
		this.marker = join(dir, 'running.json');
	}

	/** Reads the saved room (or its backup) and marks this run as started. */
	load(parse: (text: string) => RoomState | null): LoadedRoom {
		const read = (file: string) => {
			try {
				return existsSync(file) ? readFileSync(file, 'utf8') : null;
			} catch {
				return null;
			}
		};
		const loaded = chooseSavedRoom({ main: read(this.main), backup: read(this.backup), uncleanExit: existsSync(this.marker) }, parse);
		if (loaded.damaged && existsSync(this.main) && loaded.from !== 'main') {
			try {
				renameSync(this.main, join(this.dir, `room.damaged-${Date.now()}.json`));
			} catch {
				// Keeping the damaged copy is a nice-to-have.
			}
		}
		this.#writeMarker();
		return loaded;
	}

	save(state: RoomState) {
		mkdirSync(this.dir, { recursive: true });
		const tmp = `${this.main}.tmp`;
		const fd = openSync(tmp, 'w');
		try {
			writeSync(fd, JSON.stringify(state));
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
		if (existsSync(this.main)) {
			try {
				renameSync(this.main, this.backup);
			} catch {
				// Without a backup the new file still replaces the old one below.
			}
		}
		renameSync(tmp, this.main);
	}

	/** Called on a clean stop, so the next start knows nothing crashed. */
	markCleanExit() {
		try {
			rmSync(this.marker, { force: true });
		} catch {
			// If it stays, the next start only pauses the current song.
		}
	}

	#writeMarker() {
		try {
			mkdirSync(this.dir, { recursive: true });
			const fd = openSync(this.marker, 'w');
			writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
			closeSync(fd);
		} catch {
			// Without the marker a crash looks like a clean exit; nothing else breaks.
		}
	}
}
