/**
 * The one animation frame loop every screen shares. Anything that moves or redraws each frame (the
 * Soundstage's song clock, its background looks, level meters, sound waves) is a job here rather
 * than its own `requestAnimationFrame` loop (thread "Stop frame drops across the app", Trevor,
 * 2026-12-13: "Is there some centralized framework we can use so frame drop improvements occur in
 * all parts of the app?").
 *
 * In each frame every job's `read` runs first, then every job's `write`, so no job reads the page's
 * layout after another has changed it (reading layout after a change makes the browser lay the page
 * out again at once: https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing).
 * Svelte then updates the page once for all of them, after the frame's jobs (Svelte batches state
 * changes into one update in a microtask: https://svelte.dev/docs/svelte/svelte#tick). Extra jobs
 * wait while frames run behind (`FrameBudget` in core/stage/frame-budget.ts).
 */
import { FrameBudget, jobDue, type JobTiming } from '#lib/core/stage/frame-budget.ts';
import { FrameTally } from '#lib/core/stage/frame-health.ts';

/** What a job is given each frame. */
export interface Frame {
	/** The frame's timestamp: when its rendering began, on the `performance.now()` clock. */
	time: number;
	/** Ms since the last frame of the loop (0 for the first). */
	gap: number;
	/** Frames are running behind: a frame was dropped or the last one's work ran long. */
	behind: boolean;
}

/** A job's work: a function is a write; reads of the page's layout go in `read`. */
export type FrameWork = ((frame: Frame) => void) | { read?: (frame: Frame) => void; write?: (frame: Frame) => void };

export interface FrameOptions {
	/** Decoration only (meters, waves, background looks): waits while frames run behind. */
	extra?: boolean;
	/** The least time between runs, in ms. Default: every frame. */
	every?: number;
}

interface Job extends JobTiming {
	read?: (frame: Frame) => void;
	write?: (frame: Frame) => void;
}

const jobs = new Set<Job>();
const budget = new FrameBudget();
/** Every frame of the loop, for the frame report (src/lib/client/frame-report.ts). */
export const frameTally = new FrameTally();
let handle = 0;
/** The loop has just started again, so its first gap is a pause, not dropped frames. */
let fresh = true;
/** Ms the last frame's jobs took, with the page update they caused. */
let work = 0;

function run(time: number) {
	handle = 0;
	const started = performance.now();
	const { gap, behind } = budget.frame(time, work);
	const frame: Frame = { time, gap, behind };
	frameTally.frame(fresh ? 0 : gap, budget.refresh);
	fresh = false;
	const due = [...jobs].filter((job) => jobDue(job, time, behind, budget.refresh));
	for (const job of due) attempt(job.read, frame);
	for (const job of due) {
		attempt(job.write, frame);
		job.last = time;
	}
	// Queued after the jobs' state changes, so it runs after Svelte has updated the page for them.
	queueMicrotask(() => (work = performance.now() - started));
	if (jobs.size > 0) handle = requestAnimationFrame(run);
}

/** One job's failure is reported and the others still run. */
function attempt(step: ((frame: Frame) => void) | undefined, frame: Frame) {
	if (!step) return;
	try {
		step(frame);
	} catch (error) {
		reportError(error);
	}
}

/** Runs `work` every frame (or as `options` say) until the returned function is called. */
export function everyFrame(work: FrameWork, options: FrameOptions = {}): () => void {
	const steps = typeof work === 'function' ? { write: work } : work;
	const job: Job = { ...steps, extra: options.extra ?? false, every: options.every ?? 0, last: null };
	jobs.add(job);
	if (!handle) {
		fresh = true;
		handle = requestAnimationFrame(run);
	}
	return () => {
		jobs.delete(job);
		if (jobs.size === 0 && handle) {
			cancelAnimationFrame(handle);
			handle = 0;
		}
	};
}

/** Runs `work` once, in the next frame, unless the returned function is called first. */
export function nextFrame(work: (frame: Frame) => void): () => void {
	const stop = everyFrame((frame) => {
		stop();
		work(frame);
	});
	return stop;
}
