/**
 * Crash recovery rules (Trevor, 2026-12-03: "crash recovery"). The room server saves the room
 * after every change; these pure rules decide what to load after a restart and how to resume.
 * The file handling itself is in box/room-file.ts.
 */
import type { RoomState } from '../room/queue.ts';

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

/**
 * Keeps "Let guests join from anywhere" up: if the tunnel helper (cloudflared) stops while the
 * host wants it on, it is opened again with growing waits. Also used at start-up, so a tunnel
 * that was on before a crash comes back. The server calls `tunnelStep` every few seconds.
 */
export interface TunnelWatch {
	/** The host turned it on (and has not turned it off). */
	wanted: boolean;
	/** The last public address guests were given, to tell whether it changed. */
	lastUrl: string | null;
	/** Failed tries in a row. */
	failures: number;
	/** No new try before this time (ms). */
	nextTryAt: number;
}

export const TUNNEL_RETRY_MS = [5_000, 15_000, 45_000, 120_000] as const;

export function newTunnelWatch(wanted = false, lastUrl: string | null = null): TunnelWatch {
	return { wanted, lastUrl, failures: 0, nextTryAt: 0 };
}

/**
 * Whether the room server opens remote access when it starts: when it was on before (a crash or
 * restart), and always when the host has a named tunnel, so guests who keep Songbird on their home
 * screen find the room at its fixed address every night (Trevor, 2026-12-03, option A in
 * src/lib/core/joining/install.ts). The host can still turn it off for the night.
 */
export function tunnelWantedAtStart(wasOn: boolean, namedTunnelSetUp: boolean): boolean {
	return wasOn || namedTunnelSetUp;
}

/** Whether to reopen the tunnel now. */
export function tunnelStep(watch: TunnelWatch, current: string | null, now: number): 'reopen' | 'none' {
	if (!watch.wanted || current !== null || now < watch.nextTryAt) return 'none';
	return 'reopen';
}

/** After a reopen try: what changed for the host to hear about, and the next wait. */
export function afterTunnelTry(
	watch: TunnelWatch,
	result: { publicUrl: string } | { error: unknown },
	now: number
): { watch: TunnelWatch; tell: 'tunnel-changed' | 'tool-restarted' | 'tunnel-failed' | null } {
	if ('publicUrl' in result) {
		const tell = watch.lastUrl === null || watch.lastUrl === result.publicUrl ? 'tool-restarted' : 'tunnel-changed';
		return { watch: { ...watch, lastUrl: result.publicUrl, failures: 0, nextTryAt: 0 }, tell };
	}
	const failures = watch.failures + 1;
	const wait = TUNNEL_RETRY_MS[Math.min(failures - 1, TUNNEL_RETRY_MS.length - 1)];
	// Tell the host once, on the second failure in a row; a single blip fixes itself.
	return { watch: { ...watch, failures, nextTryAt: now + wait }, tell: failures === 2 ? 'tunnel-failed' : null };
}
