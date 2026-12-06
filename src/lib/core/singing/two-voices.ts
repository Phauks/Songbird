/**
 * Two singers at once (approved mockup "Two singers at once", 2026-12-06): where the lyrics mark a
 * line as sung over the line before it (`TimedLine.together`, from Unison's line times), the notes
 * lane draws a second note track from the backing vocals (`Melody.backing`), each track in the
 * colour of the singer it most likely is. Outside those stretches the lane keeps one track: the
 * backing stem also holds harmonies, and drew a false second pitch in 20% of solo singing in our
 * test (/mnt/project-files/singer-labels/RESULTS.md, trial 2). Pure TypeScript.
 */
import type { TimedLine } from '../ports.ts';
import type { Melody, MelodyNote } from './melody.ts';

/** A stretch where two lines are sung at once: line `a`, and line `b` sung over it. */
export interface TogetherSpan {
	start: number;
	end: number;
	a: number;
	b: number;
}

const lineStart = (line: TimedLine) => line.words[0]?.start ?? 0;
const lineEnd = (line: TimedLine) => line.words.at(-1)?.end ?? 0;

/** The stretches where two singers sing different words at once, in song order. */
export function togetherSpans(lines: readonly TimedLine[]): TogetherSpan[] {
	const out: TogetherSpan[] = [];
	for (let b = 1; b < lines.length; b++) {
		if (!lines[b].together || !lines[b].words.length || !lines[b - 1].words.length) continue;
		const start = Math.min(lineStart(lines[b - 1]), lineStart(lines[b]));
		const end = Math.max(lineEnd(lines[b - 1]), lineEnd(lines[b]));
		if (end > start) out.push({ start: Math.max(start, lineStart(lines[b])), end, a: b - 1, b });
	}
	return out;
}

/** Notes whose middle falls inside a span. */
function inside(notes: readonly MelodyNote[], span: { start: number; end: number }): MelodyNote[] {
	return notes.filter((n) => {
		const mid = (n.start + n.end) / 2;
		return mid >= span.start && mid < span.end;
	});
}

function median(values: number[]): number | null {
	if (!values.length) return null;
	const s = [...values].sort((x, y) => x - y);
	return s[s.length >> 1];
}

/** The second track: the backing notes inside the stretches where two singers sing at once. */
export function secondNotes(melody: Pick<Melody, 'backing'>, lines: readonly TimedLine[]): MelodyNote[] {
	if (!melody.backing?.length) return [];
	return togetherSpans(lines).flatMap((span) => inside(melody.backing!, span));
}

/** Both tracks of one stretch, each with its singer (a colour on screen, a name for scoring). */
export interface TwoVoices {
	span: TogetherSpan;
	/** Who sings the melody's own notes (the lead stem) in this stretch. */
	lead: string;
	/** The second track's notes, and who sings them. */
	second: MelodyNote[];
	other: string;
}

/**
 * Which singer each track is, per stretch. `whoOf(line)` names the line's singer (a colour, or a
 * name), or null for a shared or untagged line. Each singer's usual pitch is the middle of the melody's
 * notes over the lines they sing alone; the track that sits higher goes to the singer who sings
 * higher. Without that to go on, the lead track goes to the line sung first. In our test the pitch
 * rule put each track nearest the right singer 73% of the time (trial 2, RESULTS.md).
 */
export function twoVoices(melody: Pick<Melody, 'notes' | 'backing'>, lines: readonly TimedLine[], whoOf: (line: number) => string | null): TwoVoices[] {
	if (!melody.backing?.length) return [];
	const spans = togetherSpans(lines);
	const inSpan = (i: number) => spans.some((s) => s.a === i || s.b === i);
	const usual = new Map<string, number | null>();
	const usualOf = (color: string) => {
		if (!usual.has(color)) {
			const pitches = lines.flatMap((line, i) => (inSpan(i) || whoOf(i) !== color ? [] : inside(melody.notes, { start: lineStart(line), end: lineEnd(line) }).map((n) => n.midi)));
			usual.set(color, median(pitches));
		}
		return usual.get(color) ?? null;
	};
	const out: TwoVoices[] = [];
	for (const span of spans) {
		const ca = whoOf(span.a);
		const cb = whoOf(span.b);
		const second = inside(melody.backing, span);
		if (!ca || !cb || ca === cb || !second.length) continue;
		const main = median(inside(melody.notes, span).map((n) => n.midi));
		const back = median(second.map((n) => n.midi));
		const ua = usualOf(ca);
		const ub = usualOf(cb);
		const leadIsA = main === null || back === null || ua === null || ub === null || ua === ub || main === back ? true : main - back > 0 === ua - ub > 0;
		out.push({ span, lead: leadIsA ? ca : cb, second, other: leadIsA ? cb : ca });
	}
	return out;
}

const middle = (n: MelodyNote) => (n.start + n.end) / 2;

/**
 * The notes one singer sings: in each stretch where they have the second track, its notes in place
 * of the lead's, so their notes lane and their score follow their own line.
 */
export function melodyFor<M extends Pick<Melody, 'notes'>>(melody: M, voices: readonly TwoVoices[], who: string): M {
	const mine = voices.filter((v) => v.other === who);
	if (!mine.length) return melody;
	const theirs = (n: MelodyNote) => mine.some((v) => middle(n) >= v.span.start && middle(n) < v.span.end);
	const notes = [...melody.notes.filter((n) => !theirs(n)), ...mine.flatMap((v) => v.second)].sort((a, b) => a.start - b.start);
	// Keep notes from overlapping, as the rest of the lane and scoring expect.
	for (let i = 1; i < notes.length; i++) if (notes[i].start < notes[i - 1].end) notes[i - 1] = { ...notes[i - 1], end: notes[i].start };
	return { ...melody, notes: notes.filter((n) => n.end > n.start) };
}
