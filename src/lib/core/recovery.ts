/**
 * Crash recovery rules (Trevor, 2026-12-03: "crash recovery"). The room server saves the room
 * after every change; these pure rules decide what to load after a restart and how to resume.
 * The file handling itself is in box/room-file.ts.
 */
import type { RoomState } from './queue.ts';

/** What was found on disk at start-up. Null means the file was not there. */
export interface SavedRoomFiles {
	main: string | null;
	backup: string | null;
	/** Set when the last run did not shut down cleanly (its "running" marker is still there). */
	uncleanExit: boolean;
}

export type LoadedRoom =
	| { from: 'main' | 'backup'; state: RoomState; uncleanExit: boolean; damaged: boolean }
	| { from: 'fresh'; state: null; uncleanExit: boolean; damaged: boolean };

/**
 * Picks the room to start with: the saved room, else the copy before the last save (a crash in
 * the middle of a save, or a damaged file), else a fresh room. `damaged` is true when a file was
 * there but could not be read, so the host can be told and diagnostics can include it.
 */
export function chooseSavedRoom(files: SavedRoomFiles, parse: (text: string) => RoomState | null): LoadedRoom {
	const read = (text: string | null) => {
		if (text === null) return null;
		try {
			return parse(text);
		} catch {
			return null;
		}
	};
	const main = read(files.main);
	if (main) return { from: 'main', state: main, uncleanExit: files.uncleanExit, damaged: false };
	const damaged = files.main !== null;
	const backup = read(files.backup);
	if (backup) return { from: 'backup', state: backup, uncleanExit: files.uncleanExit, damaged };
	return { from: 'fresh', state: null, uncleanExit: files.uncleanExit, damaged: damaged || files.backup !== null };
}

/**
 * After an unclean exit, the song that was on stage comes back paused at its start, so nobody is
 * dropped into the middle of a verse and the host decides when to go on. The queue, singers,
 * mics and settings are kept as they were. After a clean exit nothing changes.
 */
export function resumeAfterCrash(state: RoomState, now: number): RoomState {
	if (!state.nowPlaying) return state.playback ? { ...state, playback: null } : state;
	return { ...state, playback: { ...state.playback, startedAt: now, pausedAt: now } };
}
