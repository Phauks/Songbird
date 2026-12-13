/**
 * Reads a Chrome trace of the Soundstage and counts its frames, for `bun run frames`
 * (scripts/frame-check.ts). Pure functions only.
 *
 * Chrome writes one `PipelineReporter` event for each frame it meant to show, with the frame's state
 * (Chromium's frame reporter, cc/metrics/frame_sequence_metrics and
 * https://chromium.googlesource.com/chromium/src/+/main/docs/speed/metrics_changelog/2020_12_smoothness.md):
 * `STATE_PRESENTED_ALL` (everything new shown), `STATE_PRESENTED_PARTIAL` (the compositor's moves
 * shown, the page's main-thread update a frame late), `STATE_DROPPED` (nothing new shown) and
 * `STATE_NO_UPDATE_DESIRED` (nothing had changed). A glide runs on the compositor, so a dropped
 * frame is one where it stood still.
 */

export interface TraceEvent {
	name: string;
	ph?: string;
	ts: number;
	cat?: string;
	args?: { frame_reporter?: { state?: string; frame_sequence?: number; frame_source?: number } };
}

export interface FrameCounts {
	/** Seconds the counts cover. */
	seconds: number;
	shown: number;
	late: number;
	dropped: number;
}

export interface FrameReport {
	/** Frames while the lyric lines glide (from each `glide` mark for `glideMs`). */
	glide: FrameCounts;
	/** Every other frame. */
	other: FrameCounts;
	glides: number;
}

const empty = (): FrameCounts => ({ seconds: 0, shown: 0, late: 0, dropped: 0 });

/** Counts the frames in `events` (a trace's events, timestamps in µs), inside and outside the glides. */
export function frameReport(events: readonly TraceEvent[], glideMs: number): FrameReport {
	const marks = events.filter((e) => e.name === 'glide' && (e.cat ?? '').includes('user_timing')).map((e) => e.ts);
	const window = glideMs * 1000;
	const inGlide = (ts: number) => marks.some((mark) => ts >= mark && ts <= mark + window);
	const seen = new Set<string>();
	const glide = empty();
	const other = empty();
	let first = Infinity;
	let last = -Infinity;
	for (const event of events) {
		const report = event.args?.frame_reporter;
		if (event.name !== 'PipelineReporter' || event.ph !== 'b' || !report?.state) continue;
		const key = `${report.frame_sequence}:${report.frame_source}`;
		if (seen.has(key)) continue;
		seen.add(key);
		first = Math.min(first, event.ts);
		last = Math.max(last, event.ts);
		const counts = inGlide(event.ts) ? glide : other;
		if (report.state === 'STATE_PRESENTED_ALL') counts.shown++;
		else if (report.state === 'STATE_PRESENTED_PARTIAL') counts.late++;
		else if (report.state === 'STATE_DROPPED') counts.dropped++;
	}
	const span = last > first ? (last - first) / 1e6 : 0;
	glide.seconds = (marks.length * glideMs) / 1000;
	other.seconds = Math.max(0, span - glide.seconds);
	return { glide, other, glides: marks.length };
}

/** Dropped frames a second in `counts`. */
export function droppedPerSecond(counts: FrameCounts): number {
	return counts.seconds > 0 ? counts.dropped / counts.seconds : 0;
}
