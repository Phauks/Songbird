/**
 * Which work each animation frame does, for the one frame loop every screen shares
 * (`src/lib/client/frame-loop.ts`). Pure TypeScript.
 *
 * A frame is late when its work does not fit in one refresh: the browser then shows the last frame
 * again (a dropped frame). Work that keeps the song in step (the notes lane, the lyric wipe, the
 * song clock) runs every frame. Extra work that only decorates (level meters, sound waves, the
 * stage's background looks) waits while frames run behind, so the frames that matter come back on
 * time, but never more than `EXTRA_WAIT_MS`, so a meter never stops. Our own rule (thread "Stop
 * frame drops across the app", 2026-12-13), following the advice to keep each frame's work small
 * and spread out what can wait (https://web.dev/articles/optimize-long-tasks).
 */
import { RefreshMeter } from './frame-clock.ts';

/** Longest an extra job waits while frames run behind, in ms: it still runs at least ten times a second. */
export const EXTRA_WAIT_MS = 100;
/** A gap this many refreshes long means at least one frame was dropped. */
export const LATE_GAP = 1.5;
/** Work in a frame longer than this share of a refresh leaves too little for style, layout and paint. */
export const BUSY_SHARE = 0.5;

/** One job's timing: whether it is extra and the least time between its runs in ms (0 for every frame). */
export interface JobTiming {
	extra: boolean;
	every: number;
	/** When it last ran (a frame timestamp), or null before its first run. */
	last: number | null;
}

export class FrameBudget {
	#meter = new RefreshMeter();

	/**
	 * Takes in the frame that began at `frameTime` (ms) and how long the last frame's own work took
	 * (ms, its jobs and the page updates they caused). Returns the frame: its gap since the last one
	 * and whether frames are running behind.
	 */
	frame(frameTime: number, lastWork: number): { gap: number; behind: boolean } {
		const gap = this.#meter.frame(frameTime);
		const refresh = this.#meter.refresh;
		return { gap, behind: gap > refresh * LATE_GAP || lastWork > refresh * BUSY_SHARE };
	}

	/** The display's refresh interval in ms, as measured so far. */
	get refresh(): number {
		return this.#meter.refresh;
	}
}

/**
 * Whether a job runs in the frame that began at `frameTime`. A job with `every` runs once that long
 * has passed since its last run, less half a refresh so a 100 ms job at 60 Hz keeps to every sixth
 * frame. An extra job also waits while frames run `behind`, up to `EXTRA_WAIT_MS`.
 */
export function jobDue(job: JobTiming, frameTime: number, behind: boolean, refresh: number): boolean {
	if (job.last === null) return true;
	const since = frameTime - job.last;
	if (job.every > 0 && since < job.every - refresh / 2) return false;
	if (job.extra && behind && since < EXTRA_WAIT_MS) return false;
	return true;
}
