import { gapsOf, songTimeAt, type PlayPlan, type GapKind, type SongMap, type Span } from './trim.ts';

/**
 * The host's song timeline (approved player mockup, 2026-12-04; Trevor: "show more info in the
 * timeline of songs, to show where singing occurs and where it does not (ex. intro)"): the song
 * from start to end in pieces that are either sung or one of the gaps (intro, break, outro).
 */
export interface TimelinePart extends Span {
	kind: 'sung' | GapKind;
}

/** Seconds the player's Back and Forward buttons move the song. */
export const SEEK_STEP_SECONDS = 15;

/**
 * Where the Soundstage's bar sends the song when it is let go at `played` seconds: that bar counts
 * the seconds the song plays for (`length`), without what a trim skips, and the room's `seek` takes
 * song time. It stops a second before the end, as the room does for an untrimmed song, so a drag to
 * the end never ends the song.
 */
export function songTimeOnBar(plan: PlayPlan | undefined, played: number, length: number): number {
	const at = Math.max(0, Math.min(length - 1, played));
	return plan ? songTimeAt(plan, at) : at;
}

/**
 * Shortest gap the timeline shows, in seconds. Shorter pauses between lines stay part of the sung
 * stretch, so the bar does not break into slivers. Our own choice, a little longer than one bar.
 */
export const TIMELINE_GAP = 5;

/** The song cut into sung parts and gaps, covering 0 to `duration`. With no sung lines it is one sung part. */
export function timelineParts(map: SongMap | null, duration: number, minimum = TIMELINE_GAP): TimelinePart[] {
	if (duration <= 0) return [];
	if (!map?.lines.length) return [{ kind: 'sung', from: 0, to: duration }];
	const gaps = gapsOf({ ...map, duration }, minimum);
	const parts: TimelinePart[] = [];
	let at = 0;
	for (const gap of gaps) {
		const from = Math.max(at, Math.min(duration, gap.from));
		const to = Math.min(duration, gap.to);
		if (to <= from) continue;
		if (from > at) parts.push({ kind: 'sung', from: at, to: from });
		parts.push({ kind: gap.kind, from, to });
		at = to;
	}
	if (at < duration) parts.push({ kind: 'sung', from: at, to: duration });
	return parts;
}
