/**
 * Frame reports from real devices: how smoothly one screen (a Soundstage, the host screen or a
 * guest's screen) drew its frames over the last minute, sent to the room's log so the host's
 * diagnostics file shows it (thread "Stop frame drops across the app", Trevor 2026-12-13). Headless
 * tests draw in software (docs/motion.md, "Checking frames"), so only a real device shows how
 * Songbird runs on it.
 *
 * Two sources, both on the device:
 * - the shared frame loop (src/lib/client/frame-loop.ts) gives every frame's gap, in every browser;
 * - Long Animation Frames, in Chromium browsers only, name the script behind each frame that took
 *   longer than 50 ms (https://developer.chrome.com/docs/web-platform/long-animation-frames,
 *   https://w3c.github.io/long-animation-frames/).
 *
 * A report is a flat record (parsed like a sound report, core/sound/sound-report.ts); nothing in
 * it names a person or a song.
 */
import { parseFlatReport, type SoundReport } from '../sound/sound-report.ts';
import { LATE_GAP } from './frame-budget.ts';

/** The parts of a Long Animation Frame entry a report uses. */
export interface LongFrame {
	duration: number;
	blockingDuration?: number;
	scripts?: readonly { duration: number; sourceURL?: string; sourceFunctionName?: string; invoker?: string }[];
}

/** One minute's frames, as sent to the room. */
export interface FrameHealth extends SoundReport {
	seconds: number;
	/** Frames the loop ran. */
	frames: number;
	/** Frames that would have been shown in the gaps but were not. */
	dropped: number;
	/** The display's refresh, in ms. */
	refreshMs: number;
	/** Longest gap between two frames, in ms. */
	worstGapMs: number;
	/** Frames longer than 50 ms (Long Animation Frames; 0 where the browser has none). */
	longFrames: number;
	/** Their longest, in ms. */
	longestMs: number;
	/** The script that took longest in them, "function (file) ms". */
	slowScript: string | null;
}

/**
 * Least share of frames dropped for a report to be sent: our own choice, so a smooth screen adds
 * nothing to the room's log (which keeps 500 lines, relay/src/room-log.ts).
 */
export const REPORT_DROPPED_SHARE = 0.01;
/** A frame at least this long is sent even when few frames drop. Our own choice. */
export const REPORT_LONG_FRAME_MS = 100;
/**
 * A gap longer than this is a pause, not dropped frames: browsers stop animation frames while a page
 * is hidden (https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html#animation-frames),
 * and the loop stops when no job is left. Our own bound.
 */
export const PAUSE_MS = 1000;

const fileName = (url: string) => url.replace(/[?#].*$/, '').split('/').pop() || url;

/** Counts one screen's frames until `take` hands them over. */
export class FrameTally {
	#frames = 0;
	#dropped = 0;
	#worstGap = 0;
	#refresh = 1000 / 60;
	#long: LongFrame[] = [];

	/** One frame of the loop, `gap` ms after the last one, on a display that refreshes every `refresh` ms. */
	frame(gap: number, refresh: number): void {
		this.#frames++;
		this.#refresh = refresh;
		if (gap <= 0 || gap > PAUSE_MS) return;
		this.#worstGap = Math.max(this.#worstGap, gap);
		if (gap > refresh * LATE_GAP) this.#dropped += Math.round(gap / refresh) - 1;
	}

	/** A Long Animation Frame entry. */
	longFrame(entry: LongFrame): void {
		this.#long.push(entry);
	}

	/** The report for the last `seconds`, and starts again. */
	take(seconds: number): FrameHealth {
		let slowest: { duration: number; name: string } | null = null;
		for (const frame of this.#long) {
			for (const script of frame.scripts ?? []) {
				if (slowest && script.duration <= slowest.duration) continue;
				const where = script.sourceURL ? ` (${fileName(script.sourceURL)})` : '';
				slowest = { duration: script.duration, name: `${script.sourceFunctionName || script.invoker || 'script'}${where}` };
			}
		}
		const report: FrameHealth = {
			seconds: Math.round(seconds),
			frames: this.#frames,
			dropped: this.#dropped,
			refreshMs: Math.round(this.#refresh * 10) / 10,
			worstGapMs: Math.round(this.#worstGap),
			longFrames: this.#long.length,
			longestMs: Math.round(Math.max(0, ...this.#long.map((frame) => frame.duration))),
			slowScript: slowest ? `${slowest.name} ${Math.round(slowest.duration)} ms` : null
		};
		this.#frames = 0;
		this.#dropped = 0;
		this.#worstGap = 0;
		this.#long = [];
		return report;
	}
}

/** Whether a report says enough to be sent: frames ran and some dropped, or one ran long. */
export function worthSending(report: FrameHealth): boolean {
	if (report.frames === 0) return false;
	return report.dropped / (report.frames + report.dropped) >= REPORT_DROPPED_SHARE || report.longestMs >= REPORT_LONG_FRAME_MS;
}

/** Most frame reports kept from one screen a minute: one is sent a minute (client/frame-report.ts), so this leaves room for one early. */
export const FRAME_REPORTS_PER_MINUTE = 2;

/** The socket message that carries a frame report. */
export interface FrameReportMessage {
	type: 'frameReport';
	report: FrameHealth;
}

/** The report in a socket message `{ type: 'frameReport', report }`, checked, or null. */
export function parseFrameReport(text: string): SoundReport | null {
	return parseFlatReport(text, 'frameReport');
}
