/**
 * Sends this screen's frame report to the room's log once a minute, when frames dropped or one ran
 * long (core/stage/frame-health.ts). The host sees it in the diagnostics file. Nothing leaves the
 * room: the log is the room's own and is deleted with it (relay/src/room-log.ts).
 */
import { frameTally } from '#lib/client/frame-loop.ts';
import { worthSending, type FrameReportMessage, type LongFrame } from '#lib/core/stage/frame-health.ts';

/** How often a report is sent, in ms. Our own choice. */
export const FRAME_REPORT_MS = 60_000;

/** Starts the reports; `send` gets each one. Returns a function that stops them. */
export function reportFrames(send: (message: FrameReportMessage) => void): () => void {
	let observer: PerformanceObserver | null = null;
	// Long Animation Frames exist only in Chromium browsers (https://developer.chrome.com/docs/web-platform/long-animation-frames).
	if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) {
		observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) frameTally.longFrame(entry as unknown as LongFrame);
		});
		observer.observe({ type: 'long-animation-frame', buffered: true });
	}
	let since = performance.now();
	const timer = setInterval(() => {
		const now = performance.now();
		const report = frameTally.take((now - since) / 1000);
		since = now;
		if (worthSending(report)) send({ type: 'frameReport', report });
	}, FRAME_REPORT_MS);
	return () => {
		clearInterval(timer);
		observer?.disconnect();
	};
}
