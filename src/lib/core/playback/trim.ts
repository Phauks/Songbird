/**
 * Skipping intros, trimming instrumental breaks, fading long endings and ending a song early.
 *
 * The recording is never edited. A song plays as a play plan: the kept pieces of the song, in
 * original song time, joined with a short crossfade. Lyrics, the notes lane and scoring keep
 * reading original song time, so nothing has to be re-timed (docs: the "Trim intros, breaks and
 * long songs" proposal, 2026-12-03).
 *
 * The rules here are our own design. Cuts land on bar lines and keep a lead-in of 2 bars before
 * singing, so the singer hears the music before coming in.
 */

/** A stretch of song time in seconds. */
export interface Span {
	from: number;
	to: number;
}

/** A sung line: its time, and its words when they are known (from the lyrics), for finding repeats. */
export interface SungLine extends Span {
	text?: string;
}

/**
 * What a song is made of, saved once when the song is prepared. Times are seconds of the
 * recording. `lines` are the sung lines in order (from the lyric timings, or from where the
 * vocal stem is loud when there are no lyrics). `beats` and `downbeats` (bar starts, a subset
 * of beats) come from a beat tracker; both may be empty, and every rule then falls back to
 * plain fades.
 */
export interface SongMap {
	duration: number;
	lines: SungLine[];
	beats: number[];
	downbeats: number[];
}

export type TrimChoice = 'off' | 'button' | 'auto';

/**
 * The room's choices. Every step that changes the audio can be configured or turned off
 * (Trevor, 2026-12-03: "all our processing of audio should be able to be configured or enabled
 * and disabled").
 */
export interface TrimSettings {
	intro: TrimChoice;
	breaks: TrimChoice;
	/** Fade out a long ending a couple of bars after the last line. */
	outroFade: boolean;
	/** Singers' phones may press Skip intro and Skip break, not only the host. */
	phoneSkips: boolean;
	/** An intro, break or ending at least this long (seconds) can be skipped. */
	longGap: number;
	/** Joints: one beat ('beat'), a set number of seconds, or a hard cut ('off'). */
	crossfade: 'beat' | 'off' | number;
	/** Land cuts on bar lines when the song has them; off uses plain times. */
	snapToBars: boolean;
	/** Bars of music kept before the line a cut lands on (0 to 8). */
	leadInBars: number;
	/** Seconds a faded ending or "Fade out now" takes; 0 stops at once. */
	fadeOut: number;
	/** How long songs play unless the host picks a length for one (QueueEntry.length). */
	length: SongLength;
	/**
	 * In a Shorter song (or one with an "Up to" length), drop a chorus or verse whose words repeat
	 * an earlier one, keeping the first and the last time it is sung.
	 */
	dropRepeats: boolean;
}

/** Our own starting guesses, to be tuned on real songs. */
export const DEFAULT_TRIM: TrimSettings = {
	intro: 'button',
	breaks: 'button',
	outroFade: true,
	phoneSkips: true,
	longGap: 15,
	crossfade: 'beat',
	snapToBars: true,
	leadInBars: 2,
	fadeOut: 2,
	length: 'full',
	dropRepeats: true
};

/** How cuts are placed and joined; the parts of TrimSettings the plan rules read. */
export type CutSettings = Pick<TrimSettings, 'crossfade' | 'snapToBars' | 'leadInBars' | 'fadeOut'>;

/**
 * How a song plays: kept pieces in song time, in order, each joined to the next with a
 * crossfade of `fade` seconds. `fadeOut`, when set, fades the last piece out over its final
 * seconds (a faded ending or "Fade out now").
 */
export interface PlayPlan {
	segments: Span[];
	fade: number;
	fadeOut?: number;
}

export type GapKind = 'intro' | 'break' | 'outro';

/** A stretch with nothing to sing. `next` is the line that follows it, if any. */
export interface Gap extends Span {
	kind: GapKind;
	next: number | null;
}

/** Bars kept before the line a cut lands on. */
export const LEAD_IN_BARS = 2;
/** Seconds of lead-in when the song has no bar lines. */
export const LEAD_IN_SECONDS = 4;
/** Crossfade length when the song has no beats. */
export const PLAIN_FADE = 1.5;
/** A cut must save at least this many seconds, or it is not worth a jump. */
export const MIN_CUT = 4;
/** How long a faded ending or "Fade out now" takes. */
export const FADE_OUT = 2;
/** Live presses jump no sooner than this, so the player can schedule the joint. */
export const SCHEDULE_AHEAD = 0.25;

const EPSILON = 1e-6;

/** The plan that plays the whole song. */
export function fullPlan(map: Pick<SongMap, 'duration' | 'beats'>, settings: CutSettings = DEFAULT_TRIM): PlayPlan {
	return { segments: [{ from: 0, to: map.duration }], fade: fadeFor(map, settings) };
}

/** The crossfade a plan uses: one beat, the chosen seconds, or 0 for a hard cut. */
export function fadeFor(map: Pick<SongMap, 'beats'>, settings: CutSettings): number {
	if (settings.crossfade === 'off') return 0;
	if (typeof settings.crossfade === 'number') return Math.max(0, settings.crossfade);
	return crossfadeFor(map);
}

/** The map cuts are placed on: without bar lines when snapping is off. */
function cutMap(map: SongMap, settings: CutSettings): SongMap {
	return settings.snapToBars ? map : { ...map, downbeats: [] };
}

/** One beat at the song's typical tempo, kept between 0.25 and 0.6 s; plain fades without beats. */
export function crossfadeFor(map: Pick<SongMap, 'beats'>): number {
	const beat = medianStep(map.beats);
	if (beat === null) return PLAIN_FADE;
	return Math.min(0.6, Math.max(0.25, beat));
}

function medianStep(times: readonly number[]): number | null {
	if (times.length < 3) return null;
	const steps = times
		.slice(1)
		.map((t, i) => t - times[i])
		.filter((s) => s > 0)
		.sort((a, b) => a - b);
	if (steps.length === 0) return null;
	return steps[Math.floor(steps.length / 2)];
}

/**
 * The gaps already found for each song map and minimum. The Soundstage asks for the gap it is in
 * every frame (`breakAt`); a song's map does not change while it plays, so its gaps are found once.
 * Callers must not change what they are given.
 */
const foundGaps = new WeakMap<SongMap, Map<number, Gap[]>>();

/** Every stretch with nothing to sing that is at least `minimum` seconds long. */
export function gapsOf(map: SongMap, minimum: number): readonly Gap[] {
	let byMinimum = foundGaps.get(map);
	if (!byMinimum) foundGaps.set(map, (byMinimum = new Map()));
	const known = byMinimum.get(minimum);
	if (known) return known;
	const gaps = findGaps(map, minimum);
	byMinimum.set(minimum, gaps);
	return gaps;
}

function findGaps(map: SongMap, minimum: number): Gap[] {
	const gaps: Gap[] = [];
	const { lines, duration } = map;
	if (lines.length === 0) return gaps;
	if (lines[0].from >= minimum) gaps.push({ kind: 'intro', from: 0, to: lines[0].from, next: 0 });
	// The latest end so far, not the line before's: in a duet a long line can run under short ones,
	// and its singing is no break (second app review, finding 41).
	let sungTo = lines[0].to;
	for (let i = 1; i < lines.length; i++) {
		const to = lines[i].from;
		if (to - sungTo >= minimum) gaps.push({ kind: 'break', from: sungTo, to, next: i });
		sungTo = Math.max(sungTo, lines[i].to);
	}
	const last = sungTo;
	if (duration - last >= minimum) gaps.push({ kind: 'outro', from: last, to: duration, next: null });
	return gaps;
}

/** The gap that `t` is in, if it is at least `minimum` long, with the seconds until singing. */
export function gapAt(map: SongMap, t: number, minimum: number): (Gap & { remaining: number }) | null {
	const gap = gapsOf(map, minimum).find((g) => t >= g.from && t < g.to);
	return gap ? { ...gap, remaining: gap.to - t } : null;
}

/** Where a jump into the gap before line `index` lands: a bar line 2 bars before it is sung. */
export function landingBefore(map: SongMap, index: number, leadInBars = LEAD_IN_BARS): number {
	const line = map.lines[index];
	const floor = sungUntil(map.lines, index);
	let landing: number;
	const bar = lastAtOrBefore(map.downbeats, line.from + EPSILON);
	if (bar === -1) landing = line.from - (leadInBars * LEAD_IN_SECONDS) / LEAD_IN_BARS;
	else landing = map.downbeats[Math.max(0, bar - leadInBars)];
	return Math.max(floor, 0, Math.min(landing, line.from));
}

/** The latest end of the lines before line `index` (overlapping lines in a duet), or 0. */
function sungUntil(lines: SongMap['lines'], index: number): number {
	let to = 0;
	for (let i = 0; i < index; i++) to = Math.max(to, lines[i].to);
	return to;
}

/** Where a jump may leave from: the first bar line at or after `t`, or `t` itself without bars. */
export function leavingAt(map: Pick<SongMap, 'downbeats'>, t: number): number {
	const bar = map.downbeats.find((d) => d >= t - EPSILON);
	if (map.downbeats.length === 0) return t;
	return bar ?? t;
}

function lastAtOrBefore(times: readonly number[], t: number): number {
	let found = -1;
	for (let i = 0; i < times.length; i++) {
		if (times[i] <= t) found = i;
		else break;
	}
	return found;
}

/** Removes a stretch of song time from a plan. Pieces left shorter than a crossfade are dropped. */
export function cut(plan: PlayPlan, span: Span): PlayPlan {
	if (span.to - span.from <= EPSILON) return plan;
	const segments: Span[] = [];
	for (const s of plan.segments) {
		if (span.to <= s.from || span.from >= s.to) {
			segments.push(s);
			continue;
		}
		if (span.from > s.from) segments.push({ from: s.from, to: span.from });
		if (span.to < s.to) segments.push({ from: span.to, to: s.to });
	}
	return { ...plan, segments: segments.filter((s) => s.to - s.from > plan.fade) };
}

/** Ends a plan at song time `end`, fading out over `fadeOut` seconds. */
export function endAt(plan: PlayPlan, end: number, fadeOut = FADE_OUT): PlayPlan {
	const segments = plan.segments
		.filter((s) => s.from < end)
		.map((s) => (s.to > end ? { from: s.from, to: end } : s));
	return { ...plan, segments, fadeOut };
}

/**
 * How long a song plays: all of it, shorter (long intros, breaks and endings trimmed, and repeated
 * sections dropped once the map knows them), or up to a number of seconds.
 */
export type SongLength = 'full' | 'shorter' | number;

/** The "Up to" choices the host is offered, in seconds. */
export const LENGTH_CAPS = [120, 150, 180] as const;

/** Checks a length sent by a screen. */
export function isSongLength(value: unknown): value is SongLength {
	return value === 'full' || value === 'shorter' || (typeof value === 'number' && (LENGTH_CAPS as readonly number[]).includes(value));
}

/**
 * The plan a song starts with, from the room's settings and the song's length: automatic skips,
 * a faded ending, and for a shorter song trims of every long gap. "Up to" a length then ends the
 * song after the line that reaches it, on a bar line, with the usual fade.
 */
export function planPlayback(song: SongMap, settings: TrimSettings, length: SongLength = 'full'): PlayPlan {
	if (length === 'full') return planGaps(song, settings);
	const shorter: TrimSettings = { ...settings, intro: 'auto', breaks: 'auto', outroFade: true };
	let plan = planGaps(song, shorter);
	if (settings.dropRepeats) {
		const map = cutMap(song, settings);
		for (const span of repeatCuts(map, settings.leadInBars)) plan = cut(plan, span);
	}
	if (typeof length === 'number' && playedLength(plan) > length) {
		const map = cutMap(song, settings);
		const t = songTimeAt(plan, length - settings.fadeOut);
		plan = endEarly(map, plan, t - SCHEDULE_AHEAD, 'after-line', settings);
	}
	return plan;
}

function planGaps(song: SongMap, settings: TrimSettings): PlayPlan {
	const map = cutMap(song, settings);
	let plan = fullPlan(map, settings);
	for (const gap of gapsOf(map, settings.longGap)) {
		if (gap.kind === 'intro' && settings.intro === 'auto') {
			const to = landingBefore(map, 0, settings.leadInBars);
			if (to >= MIN_CUT) plan = cut(plan, { from: 0, to });
		} else if (gap.kind === 'break' && settings.breaks === 'auto' && gap.next !== null) {
			const span = breakCut(map, gap, settings.leadInBars);
			if (span) plan = cut(plan, span);
		} else if (gap.kind === 'outro' && settings.outroFade) {
			const end = outroEnd(map, gap.from, settings);
			if (map.duration - end >= MIN_CUT) plan = endAt(plan, end, settings.fadeOut);
		}
	}
	return plan;
}

/** The part of a break that a trim removes: from a bar line just after the last word to the lead-in. */
function breakCut(map: SongMap, gap: Gap, leadInBars: number): Span | null {
	if (gap.next === null) return null;
	const bar = medianStep(map.downbeats);
	const from = leavingAt(map, gap.from + (bar === null ? 1 : bar / 2));
	const to = landingBefore(map, gap.next, leadInBars);
	return to - from >= MIN_CUT ? { from, to } : null;
}

/** Where a faded ending stops: 2 bars after the last line, or a few seconds without bars. */
function outroEnd(map: SongMap, lastLineEnd: number, settings: CutSettings): number {
	const bars = map.downbeats.filter((d) => d >= lastLineEnd - EPSILON);
	const end = bars.length > LEAD_IN_BARS ? bars[LEAD_IN_BARS] : lastLineEnd + LEAD_IN_SECONDS;
	return Math.min(map.duration, end + settings.fadeOut);
}

/** Total seconds the plan plays (each joint overlaps by the crossfade). */
export function playedLength(plan: PlayPlan): number {
	const sum = plan.segments.reduce((total, s) => total + (s.to - s.from), 0);
	return Math.max(0, sum - plan.fade * Math.max(0, plan.segments.length - 1));
}

/**
 * Song time after `played` seconds of playing the plan. Each joint is placed in the middle of
 * its crossfade, so song time jumps from the end of one piece to the start of the next there.
 */
export function songTimeAt(plan: PlayPlan, played: number): number {
	let left = Math.max(0, played);
	const half = plan.fade / 2;
	for (let i = 0; i < plan.segments.length; i++) {
		const s = plan.segments[i];
		const head = i === 0 ? 0 : half;
		const tail = i === plan.segments.length - 1 ? 0 : half;
		const length = s.to - s.from - head - tail;
		if (left < length || i === plan.segments.length - 1) return Math.min(s.to, s.from + head + left);
		left -= length;
	}
	return 0;
}

/** Seconds played when the plan reaches song time `t`, or null if `t` is skipped. */
export function playedTimeAt(plan: PlayPlan, t: number): number | null {
	let played = 0;
	const half = plan.fade / 2;
	for (let i = 0; i < plan.segments.length; i++) {
		const s = plan.segments[i];
		const head = i === 0 ? 0 : half;
		const tail = i === plan.segments.length - 1 ? 0 : half;
		if (t >= s.from + head - EPSILON && t <= s.to - tail + EPSILON) return played + (t - s.from - head);
		played += s.to - s.from - head - tail;
	}
	return null;
}

/**
 * Going to song time `t` (the host's seek bar): the plan to play and the seconds played there. A
 * point the plan skips is wanted after all, so the cut around it is put back: a skipped intro
 * plays from the start again, a skipped break joins its two pieces, and a song ended early plays
 * on to `duration`. Our own rule: the host chose that point, so it plays.
 */
export function seekIn(plan: PlayPlan, t: number, duration: number): { plan: PlayPlan; played: number } {
	const segments = plan.segments;
	if (!segments.length) return { plan: { ...plan, segments: [{ from: 0, to: duration }] }, played: t };
	let next = plan;
	if (!segments.some((s) => t >= s.from - EPSILON && t <= s.to + EPSILON)) {
		const after = segments.findIndex((s) => s.from > t);
		if (after === 0) next = { ...plan, segments: [{ from: 0, to: segments[0].to }, ...segments.slice(1)] };
		else if (after === -1) {
			const last = segments[segments.length - 1];
			const { fadeOut: _ended, ...rest } = plan;
			next = { ...rest, segments: [...segments.slice(0, -1), { from: last.from, to: Math.max(last.to, duration) }] };
		} else {
			const joined = { from: segments[after - 1].from, to: segments[after].to };
			next = { ...plan, segments: [...segments.slice(0, after - 1), joined, ...segments.slice(after + 1)] };
		}
	}
	// Inside a crossfade the joint stands for the point, so the nearest played second is taken.
	const half = next.fade / 2;
	const played = playedTimeAt(next, t) ?? playedTimeAt(next, t + half) ?? playedTimeAt(next, t - half) ?? 0;
	return { plan: next, played };
}

/** The stretches of song time that count for scoring (notes outside them are not heard). */
export function rangesFor(plan: PlayPlan): Span[] {
	return plan.segments.map((s) => ({ ...s }));
}

export type SkipKind = 'intro' | 'break';

/**
 * A live Skip intro or Skip break at song time `now`: the new plan, or null when there is
 * nothing worth skipping. The jump leaves at the next bar line and lands 2 bars before singing.
 */
export function skip(
	song: SongMap,
	plan: PlayPlan,
	now: number,
	settings: Pick<TrimSettings, 'longGap'> & CutSettings
): { kind: SkipKind; plan: PlayPlan } | null {
	const map = cutMap(song, settings);
	const gap = gapAt(map, now, settings.longGap);
	if (!gap || gap.kind === 'outro' || gap.next === null) return null;
	const from = leavingAt(map, now + SCHEDULE_AHEAD);
	const to = landingBefore(map, gap.next, settings.leadInBars);
	if (to - from < MIN_CUT) return null;
	return { kind: gap.kind, plan: cut(plan, { from, to }) };
}

export type EndMode = 'after-line' | 'now';

/**
 * The host ends the song early at song time `now`. "after-line" lets the line being sung (or
 * the next one, in a gap) finish and fades out on the following bar line; "now" fades out at
 * once.
 */
export function endEarly(song: SongMap, plan: PlayPlan, now: number, mode: EndMode, settings: CutSettings = DEFAULT_TRIM): PlayPlan {
	const map = cutMap(song, settings);
	const fade = settings.fadeOut;
	if (mode === 'now') return endAt(plan, now + SCHEDULE_AHEAD + fade, fade);
	const line = map.lines.find((l) => l.to > now);
	if (!line) return endAt(plan, now + SCHEDULE_AHEAD + fade, fade);
	const end = leavingAt(map, line.to);
	return endAt(plan, end + fade, fade);
}

/** The pieces of `plan` that ending it at song time `end` cuts short or drops, for `keepPlaying`. */
export function cutByEnd(plan: PlayPlan, end: number): Span[] {
	return plan.segments.filter((s) => s.to > end).map((s) => ({ ...s }));
}

/**
 * Takes an early ending back: the pieces it cut (`tail`, from cutByEnd) play again, with the fade
 * the plan had before (or none). What plays up to the early end is the same in both plans, so the
 * song carries on from where it is.
 */
export function keepPlaying(plan: PlayPlan, tail: readonly Span[], fadeOut?: number): PlayPlan {
	const { fadeOut: _ended, ...rest } = plan;
	const kept = plan.segments;
	const last = kept[kept.length - 1];
	const more = last ? tail.filter((s) => s.to > last.to + EPSILON) : [...tail];
	let segments = kept;
	if (last && more.length && more[0].from <= last.to + EPSILON) segments = [...kept.slice(0, -1), { from: last.from, to: more[0].to }, ...more.slice(1)];
	else if (more.length) segments = [...kept, ...more];
	return fadeOut === undefined ? { ...rest, segments } : { ...rest, segments, fadeOut };
}

/** Song time when the plan finishes. */
export function planEnd(plan: PlayPlan): number {
	return plan.segments.length ? plan.segments[plan.segments.length - 1].to : 0;
}

/**
 * Lines from lyric timings: each line runs from its first word's start to its last word's end,
 * and keeps its words (the line's text, else its timed words) for finding repeats.
 */
export function linesFromLyrics(
	lines: readonly { text?: string; words: readonly { text?: string; start: number; end: number }[] }[]
): SungLine[] {
	return lines
		.filter((l) => l.words.length > 0)
		.map((l) => {
			const line: SungLine = { from: l.words[0].start, to: l.words[l.words.length - 1].end };
			const text = l.text ?? l.words.map((w) => w.text ?? '').join(' ');
			if (text.trim()) line.text = text;
			return line;
		})
		.sort((a, b) => a.from - b.from);
}

/**
 * A line's words, simplified for comparing: lower case, letters and digits of any script only.
 * Our own rule; punctuation and spelling of "oh" and "ooh" are left as they are.
 */
export function lineKey(text: string | undefined): string {
	return (text ?? '')
		.normalize('NFKC')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

/**
 * Two lines count as the same when their simplified words match, or when at least 80% of their
 * words do (Dice's coefficient on the words), so "and I will always love you" matches "I will
 * always love you". The 80% is our own starting guess.
 */
export function sameLine(a: string, b: string): boolean {
	if (!a || !b) return false;
	if (a === b) return true;
	const wa = a.split(' ');
	const wb = b.split(' ');
	const left = new Map<string, number>();
	for (const w of wa) left.set(w, (left.get(w) ?? 0) + 1);
	let shared = 0;
	for (const w of wb) {
		const n = left.get(w) ?? 0;
		if (n > 0) {
			shared++;
			left.set(w, n - 1);
		}
	}
	return (2 * shared) / (wa.length + wb.length) >= 0.8;
}

/** A run of lines (`first` to `last`) that sings the same words as the run starting at `of`. */
export interface Repeat {
	first: number;
	last: number;
	of: number;
}

/** A repeat must be at least this many lines and seconds long to be worth dropping. Our own guesses. */
export const MIN_REPEAT_LINES = 2;
export const MIN_REPEAT_SECONDS = 8;

/**
 * Every run of lines whose words repeat an earlier run (choruses, and verses sung twice), found
 * from the lyrics alone, longest match first, never overlapping the run it repeats. Lines with no
 * words never match, so a song timed from its melody has no repeats. Our own method; the plan
 * also named beat-synced audio similarity, which this does not need while lyrics have text.
 */
export function repeatsOf(lines: readonly SungLine[]): Repeat[] {
	const keys = lines.map((l) => lineKey(l.text));
	const repeats: Repeat[] = [];
	let i = 0;
	while (i < lines.length) {
		let best = 0;
		let from = -1;
		for (let j = 0; j < i; j++) {
			let k = 0;
			while (i + k < lines.length && j + k < i && sameLine(keys[j + k], keys[i + k])) k++;
			if (k > best) {
				best = k;
				from = j;
			}
		}
		const long = best >= MIN_REPEAT_LINES && lines[i + best - 1].to - lines[i].from >= MIN_REPEAT_SECONDS;
		if (long) {
			repeats.push({ first: i, last: i + best - 1, of: from });
			i += best;
		} else i++;
	}
	return repeats;
}

/**
 * The repeats a Shorter song drops: of each chorus or verse sung three or more times, every time
 * but the first and the last, so the song still ends on its final chorus. Our own rule.
 */
export function repeatsToDrop(lines: readonly SungLine[]): Repeat[] {
	const repeats = repeatsOf(lines);
	// A repeat of a repeat belongs to the same family as the run it repeats.
	const root = (r: Repeat): number => {
		const parent = repeats.find((p) => r.of >= p.first && r.of <= p.last);
		return parent && parent !== r ? root(parent) : r.of;
	};
	const families = new Map<number, Repeat[]>();
	for (const r of repeats) families.set(root(r), [...(families.get(root(r)) ?? []), r]);
	return [...families.values()].flatMap((family) => family.slice(0, -1));
}

/**
 * Where dropping each repeat cuts, in song time: from a bar line before the repeat's first line
 * to the bar line the same number of bars before the line after it, so the beat and the bar carry
 * on through the joint. Fewer bars of lead-in are used where a line ends too close; a repeat that
 * cannot be cut cleanly is kept. Without bar lines, the same seconds before each line.
 */
export function repeatCuts(map: SongMap, leadInBars = LEAD_IN_BARS): Span[] {
	const spans: Span[] = [];
	for (const r of repeatsToDrop(map.lines)) {
		const next = r.last + 1;
		if (next >= map.lines.length) continue;
		const floorA = sungUntil(map.lines, r.first);
		const floorB = map.lines[r.last].to;
		let span: Span | null = null;
		if (map.downbeats.length >= 2) {
			const barA = lastAtOrBefore(map.downbeats, map.lines[r.first].from + EPSILON);
			const barB = lastAtOrBefore(map.downbeats, map.lines[next].from + EPSILON);
			for (let b = leadInBars; b >= 0 && barA >= 0 && barB >= 0; b--) {
				if (barA - b < 0) continue;
				const from = map.downbeats[barA - b];
				const to = map.downbeats[barB - b];
				if (from >= floorA - EPSILON && to >= floorB - EPSILON) {
					span = { from, to };
					break;
				}
			}
		} else {
			const lead = Math.min(
				(leadInBars * LEAD_IN_SECONDS) / LEAD_IN_BARS,
				map.lines[r.first].from - floorA,
				map.lines[next].from - floorB
			);
			span = { from: map.lines[r.first].from - lead, to: map.lines[next].from - lead };
		}
		if (span && span.to - span.from >= MIN_CUT) spans.push(span);
	}
	return spans;
}

/**
 * Sung lines from a melody, for songs with no lyric timings yet: notes closer together than
 * `join` seconds belong to one line. Our own rule; the vocal stem's notes stand in for the words.
 */
export function linesFromNotes(notes: readonly Span[] | readonly { start: number; end: number }[], join = 0.8): Span[] {
	const sorted = [...notes]
		.map((n) => ('start' in n ? { from: n.start, to: n.end } : { from: n.from, to: n.to }))
		.sort((a, b) => a.from - b.from);
	const lines: Span[] = [];
	for (const note of sorted) {
		const last = lines[lines.length - 1];
		if (last && note.from - last.to < join) last.to = Math.max(last.to, note.to);
		else lines.push({ ...note });
	}
	return lines;
}

/** A song map with no beats, from lines alone: every cut then uses plain fades. */
export function plainMap(duration: number, lines: Span[]): SongMap {
	return { duration, lines, beats: [], downbeats: [] };
}

/** Beats and bar starts as the SongMapper stores them (beats.json beside the stems). */
export interface SongBeats {
	beats: number[];
	downbeats: number[];
}

/** Reads a saved beats.json; anything malformed gives null. Times are sorted and kept to the millisecond. */
export function parseBeats(value: unknown): SongBeats | null {
	if (typeof value !== 'object' || value === null) return null;
	const v = value as Record<string, unknown>;
	const times = (x: unknown): number[] | null =>
		Array.isArray(x) && x.every((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0)
			? [...new Set((x as number[]).map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b)
			: null;
	const beats = times(v.beats);
	const downbeats = times(v.downbeats ?? []);
	return beats && downbeats ? { beats, downbeats } : null;
}

/**
 * A song's map from its sung lines and, when the song has them, its beats. Times past the end of
 * the recording are dropped. Fewer than 2 bar starts cannot place a cut, so the map then has none
 * and cuts use plain times; fewer than 3 beats likewise (crossfadeFor needs 3). Our own rule.
 */
export function songMapOf(duration: number, lines: SungLine[], beats?: SongBeats | null): SongMap {
	const inside = (times: readonly number[]) => times.filter((t) => t <= duration);
	const beatTimes = beats ? inside(beats.beats) : [];
	const barTimes = beats ? inside(beats.downbeats) : [];
	return {
		duration,
		lines,
		beats: beatTimes.length >= 3 ? beatTimes : [],
		downbeats: barTimes.length >= 2 ? barTimes : []
	};
}

/** Reads a saved songmap.json; anything malformed gives null. */
export function parseSongMap(value: unknown): SongMap | null {
	if (typeof value !== 'object' || value === null) return null;
	const v = value as Record<string, unknown>;
	const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
	const times = (x: unknown): number[] | null =>
		Array.isArray(x) && x.every(num) && x.every((t, i) => i === 0 || t >= x[i - 1]) ? (x as number[]) : null;
	if (!num(v.duration) || !Array.isArray(v.lines)) return null;
	const lines: SungLine[] = [];
	for (const line of v.lines) {
		if (typeof line !== 'object' || line === null) return null;
		const { from, to, text } = line as Record<string, unknown>;
		if (!num(from) || !num(to) || (to as number) < (from as number)) return null;
		const sung: SungLine = { from: from as number, to: to as number };
		if (typeof text === 'string' && text.length <= 500) sung.text = text;
		lines.push(sung);
	}
	const beats = times(v.beats ?? []);
	const downbeats = times(v.downbeats ?? []);
	if (!beats || !downbeats) return null;
	return { duration: v.duration as number, lines, beats, downbeats };
}

/** Checks trim settings sent by a screen; returns only the valid fields, or null if none. */
export function parseTrimSettings(input: unknown): Partial<TrimSettings> | null {
	if (typeof input !== 'object' || input === null) return null;
	const v = input as Record<string, unknown>;
	const out: Partial<TrimSettings> = {};
	const choice = (x: unknown): x is TrimChoice => x === 'off' || x === 'button' || x === 'auto';
	const between = (x: unknown, lo: number, hi: number) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
	if ('intro' in v) { if (!choice(v.intro)) return null; out.intro = v.intro; }
	if ('breaks' in v) { if (!choice(v.breaks)) return null; out.breaks = v.breaks; }
	if ('outroFade' in v) { if (typeof v.outroFade !== 'boolean') return null; out.outroFade = v.outroFade; }
	if ('phoneSkips' in v) { if (typeof v.phoneSkips !== 'boolean') return null; out.phoneSkips = v.phoneSkips; }
	if ('snapToBars' in v) { if (typeof v.snapToBars !== 'boolean') return null; out.snapToBars = v.snapToBars; }
	if ('longGap' in v) { if (!between(v.longGap, 5, 120)) return null; out.longGap = v.longGap as number; }
	if ('leadInBars' in v) {
		if (!between(v.leadInBars, 0, 8) || !Number.isInteger(v.leadInBars)) return null;
		out.leadInBars = v.leadInBars as number;
	}
	if ('fadeOut' in v) { if (!between(v.fadeOut, 0, 10)) return null; out.fadeOut = v.fadeOut as number; }
	if ('length' in v) { if (!isSongLength(v.length)) return null; out.length = v.length; }
	if ('dropRepeats' in v) { if (typeof v.dropRepeats !== 'boolean') return null; out.dropRepeats = v.dropRepeats; }
	if ('crossfade' in v) {
		if (v.crossfade !== 'beat' && v.crossfade !== 'off' && !between(v.crossfade, 0.05, 4)) return null;
		out.crossfade = v.crossfade as TrimSettings['crossfade'];
	}
	return Object.keys(out).length ? out : null;
}

/** Seconds the screens show a skip notice for. */
export const SKIP_NOTICE_SECONDS = 4;

/**
 * Whether to offer Skip intro or Skip break at song time `t`, and how many seconds it would
 * save. Null while singing, in the ending, when that kind of skip is off, or when too little is
 * left to be worth a jump.
 */
export function skipOffer(song: SongMap, settings: TrimSettings, t: number): { kind: SkipKind; seconds: number } | null {
	const map = cutMap(song, settings);
	const gap = gapAt(map, Math.max(0, t), settings.longGap);
	if (!gap || gap.next === null || gap.kind === 'outro') return null;
	if ((gap.kind === 'intro' ? settings.intro : settings.breaks) === 'off') return null;
	const from = leavingAt(map, Math.max(0, t) + SCHEDULE_AHEAD);
	const to = landingBefore(map, gap.next, settings.leadInBars);
	return to - from >= MIN_CUT ? { kind: gap.kind, seconds: to - from } : null;
}

/**
 * A gap between sung lines at least this long (seconds) is a break: the screens show the break
 * line with the time left. Shorter gaps are a singer's own pauses between phrases, where the line
 * just sung stays up. It was 4 s, and a slow song then showed "Instrumental" between the lines of
 * a verse (Trevor, 2026-12-09, on "Deathloop: Déjà Vu": its lines end 4 to 6 s before the next
 * starts). 8 s is our own choice: two bars of four beats at 60 beats a minute.
 */
export const BREAK_GAP = 8;

/**
 * Seconds before a line that the break line goes, so the line comes up in time to read. Our own
 * choice.
 */
export const BREAK_LEAD = 2;

/**
 * What the screens show in a gap of `BREAK_GAP` seconds or more before a line: the kind of gap,
 * seconds until singing, the line that comes next, and whether the break line shows. It shows
 * until `BREAK_LEAD` seconds before the line, and `progress` (0 to 1) is how far through that
 * stretch it is, so its bar is full when it goes. Nothing replaces it for the last seconds
 * (Trevor, 2026-12-09: the line turning into four dots "is weird", keep only the line).
 * The stage visuals read this too, to lift their dimming during breaks.
 */
export function breakAt(map: SongMap, t: number): { kind: 'intro' | 'break'; remaining: number; progress: number; next: number; shows: boolean } | null {
	const gap = gapAt(map, t, BREAK_GAP);
	if (!gap || gap.kind === 'outro' || gap.next === null) return null;
	const remaining = gap.to - t;
	return { kind: gap.kind, remaining, progress: Math.min(1, (t - gap.from) / (gap.to - BREAK_LEAD - gap.from)), next: gap.next, shows: remaining >= BREAK_LEAD };
}

/**
 * Sung lines with each line's end moved to where the singing after it stops, from the notes found
 * in the vocals (singing/melody.ts). Word timing ends a word when its sound is placed, so a held
 * last word, or an echo of it, runs on after the line's end, and the gap after the line looked
 * longer than it is: a break showed while someone still sang. A note carries the line on when it
 * starts within `join` seconds of where the singing has got to and lasts `shortest` seconds or
 * more (shorter ones are more often another instrument heard in the vocals); a line never runs
 * past the start of the next. The numbers are our own choices, like `linesFromNotes`'s.
 */
export function heldLines<T extends Span>(lines: readonly T[], notes: readonly { start: number; end: number }[], join = 0.8, shortest = 0.25): T[] {
	const sung = notes.filter((note) => note.end - note.start >= shortest).sort((a, b) => a.start - b.start);
	if (!sung.length) return [...lines];
	return lines.map((line, i) => {
		const limit = lines[i + 1]?.from ?? Infinity;
		let to = line.to;
		for (const note of sung) {
			if (note.start > to + join || note.start >= limit) break;
			if (note.end > to) to = Math.min(note.end, limit);
		}
		return to > line.to ? { ...line, to } : line;
	});
}
