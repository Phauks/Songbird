/**
 * Where things go on the notes lane, for every lane style (Trevor, 2026-12-03: all styles stay
 * available as settings). The screens only draw what these functions return. Positions are
 * shares of the lane: x from 0 (left) to 1 (right), y from 0 (top, higher notes) to 1 (bottom).
 *
 * The look follows the approved mockups (2026-12-03): A scrolling bars, B one line at a time,
 * C words on the melody, D the singer's real line plus the band, E lyrics first with a small meter.
 * Every number below (seconds shown, padding, thresholds) is our own choice, not from a source.
 * Pure TypeScript.
 */
import { notePitch, noteRange, type Melody, type MelodyNote } from './melody.ts';
import type { TimedLyrics, TimedWord } from '../ports.ts';
import { centsOff } from './scoring.ts';

/**
 * Seconds shown behind and ahead of the playhead on the scrolling styles: 4 s in all. Our own
 * measurement (docs/notes-lane.md): on a 1,300 px lane, 62% of words fit before the next word at 8 s
 * and 91% at 4 s, so most words can sit right at their notes. The playhead stays at the same share.
 */
export const LANE_VIEW = { before: 1.25, after: 2.75 };

export interface LaneView {
	before: number;
	after: number;
}

/** Where the playhead sits, as a share of the lane's width. */
export function playheadX(view: LaneView = LANE_VIEW): number {
	return view.before / (view.before + view.after);
}

export interface PitchRange {
	/** Lowest and highest MIDI pitch the lane shows (A = 440 Hz). */
	low: number;
	high: number;
}

/** The song's notes with two semitones spare each side, and at least 18 semitones tall. */
export function laneRange(melody: Pick<Melody, 'notes' | 'tuningCents'>, keyShift = 0): PitchRange {
	const r = noteRange(melody.notes);
	if (!r) return { low: 55, high: 79 };
	const shift = melody.tuningCents / 100 + keyShift;
	let low = r.low + shift - 2;
	let high = r.high + shift + 2;
	const short = 18 - (high - low);
	if (short > 0) {
		low -= short / 2;
		high += short / 2;
	}
	return { low, high };
}

/** Height of a pitch on the lane: 0 at the top (high), 1 at the bottom (low). */
export function pitchY(midi: number, range: PitchRange): number {
	return Math.max(0, Math.min(1, (range.high - midi) / (range.high - range.low)));
}

/**
 * Moves a sung pitch by whole octaves so it shows next to the note it is aimed at: someone
 * singing an octave down still lands on the bar (when octave-free scoring is on).
 */
export function foldToward(sung: number, target: number): number {
	return sung + 12 * Math.round((target - sung) / 12);
}

/**
 * How a note looks: still to come, being sung, or how it went. Long notes look like any other
 * note: nothing about scoring shows on the lane before anyone sings (Trevor, 2026-12-06).
 */
export type NoteLook = 'next' | 'now' | 'hit' | 'part' | 'miss' | 'past';

/** Share of a note sung in tune that counts as a hit, and as partly sung. Our own picks. */
export const HIT_SHARE = 0.7;
export const PART_SHARE = 0.25;

/** `share` is the part of the note sung in tune so far, or undefined when nobody is scored. */
export function noteLook(note: MelodyNote, t: number, share: number | undefined): NoteLook {
	if (note.start > t) return 'next';
	if (note.end > t) return 'now';
	if (share === undefined) return 'past';
	return share >= HIT_SHARE ? 'hit' : share >= PART_SHARE ? 'part' : 'miss';
}

export interface LaneNote {
	index: number;
	note: MelodyNote;
	/** Left edge and width, as shares of the lane. */
	x: number;
	w: number;
	/** Centre height, as a share of the lane. */
	y: number;
	look: NoteLook;
	/** Share sung in tune so far, 0 when unknown. */
	share: number;
}

/** Index of the first note that ends after `t`. Notes are sorted by start and do not overlap. */
export function firstNoteAfter(notes: readonly MelodyNote[], t: number): number {
	let lo = 0;
	let hi = notes.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (notes[mid].end <= t) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

function layNote(
	melody: Pick<Melody, 'tuningCents'>,
	note: MelodyNote,
	index: number,
	t: number,
	from: number,
	span: number,
	range: PitchRange,
	shares: ReadonlyMap<number, number>,
	keyShift: number
): LaneNote {
	return {
		index,
		note,
		x: (note.start - from) / span,
		w: (note.end - note.start) / span,
		y: pitchY(notePitch(melody, note, keyShift), range),
		look: noteLook(note, t, shares.get(index)),
		share: shares.get(index) ?? 0
	};
}

/** Option A: the notes inside the scrolling window around song time `t`. */
export function barsLayout(
	melody: Pick<Melody, 'notes' | 'tuningCents'>,
	t: number,
	range: PitchRange,
	shares: ReadonlyMap<number, number> = new Map(),
	keyShift = 0,
	view: LaneView = LANE_VIEW
): LaneNote[] {
	const from = t - view.before;
	const to = t + view.after;
	const span = view.before + view.after;
	const out: LaneNote[] = [];
	for (let i = firstNoteAfter(melody.notes, from); i < melody.notes.length && melody.notes[i].start < to; i++)
		out.push(layNote(melody, melody.notes[i], i, t, from, span, range, shares, keyShift));
	return out;
}

/** A sung line: a lyric line when the song has timed lyrics, otherwise a run of notes. */
export interface Phrase {
	start: number;
	end: number;
	/** Indices of its first note and one past its last; equal when it has no notes. */
	first: number;
	last: number;
	words: TimedWord[];
}

/** A gap this long between notes starts a new phrase, when there are no lyrics. */
export const PHRASE_GAP = 0.8;
/** A phrase without lyrics is cut after this many seconds, so a line fits the screen. */
export const PHRASE_MAX = 8;

/** The song's phrases, in order: its lyric lines, or groups of notes split at pauses. */
export function phrases(melody: Pick<Melody, 'notes'>, lyrics?: TimedLyrics | null): Phrase[] {
	const notes = melody.notes;
	const lines = lyrics?.lines.filter((line) => line.words.length > 0) ?? [];
	if (lines.length) {
		return lines.map((line) => {
			const start = line.words[0].start;
			const end = line.words[line.words.length - 1].end;
			const first = firstNoteAfter(notes, start);
			let last = first;
			while (last < notes.length && notes[last].start < end) last++;
			return { start, end, first, last, words: line.words };
		});
	}
	const out: Phrase[] = [];
	let first = 0;
	for (let i = 1; i <= notes.length; i++) {
		const split =
			i === notes.length || notes[i].start - notes[i - 1].end >= PHRASE_GAP || notes[i].end - notes[first].start > PHRASE_MAX;
		if (split) {
			out.push({ start: notes[first].start, end: notes[i - 1].end, first, last: i, words: [] });
			first = i;
		}
	}
	return notes.length ? out : [];
}

/** The phrase being sung at `t`, or the next one during a pause; -1 after the last. */
export function phraseAt(list: readonly Phrase[], t: number): number {
	for (let i = 0; i < list.length; i++) if (list[i].end > t) return i;
	return -1;
}

export interface PhraseLayout {
	notes: LaneNote[];
	/** Playhead position across the phrase, 0 to 1. */
	playhead: number;
	/** Seconds until this phrase starts (0 once it has). */
	startsIn: number;
}

/** The time span a phrase fills across the lane: the phrase with a little room either side. */
export function phraseSpan(phrase: Pick<Phrase, 'start' | 'end'>): { from: number; span: number } {
	const pad = Math.max(0.2, (phrase.end - phrase.start) * 0.04);
	return { from: phrase.start - pad, span: phrase.end - phrase.start + 2 * pad };
}

/** Option B and C: one phrase across the whole lane, with a little room either side. */
export function phraseLayout(
	melody: Pick<Melody, 'notes' | 'tuningCents'>,
	phrase: Phrase,
	t: number,
	range: PitchRange,
	shares: ReadonlyMap<number, number> = new Map(),
	keyShift = 0
): PhraseLayout {
	const { from, span } = phraseSpan(phrase);
	const notes: LaneNote[] = [];
	for (let i = phrase.first; i < phrase.last; i++)
		notes.push(layNote(melody, melody.notes[i], i, t, from, span, range, shares, keyShift));
	return {
		notes,
		playhead: Math.max(0, Math.min(1, (t - from) / span)),
		startsIn: Math.max(0, phrase.start - t)
	};
}

/**
 * Option C: the pitch each word sits at, the note it overlaps most (null when it overlaps none,
 * such as a spoken word).
 */
export function wordPitches(words: readonly TimedWord[], melody: Pick<Melody, 'notes' | 'tuningCents'>, keyShift = 0): (number | null)[] {
	return words.map((word) => {
		let best: MelodyNote | null = null;
		let bestOverlap = 0;
		for (let i = firstNoteAfter(melody.notes, word.start); i < melody.notes.length && melody.notes[i].start < word.end; i++) {
			const n = melody.notes[i];
			const overlap = Math.min(n.end, word.end) - Math.max(n.start, word.start);
			if (overlap > bestOverlap) {
				best = n;
				bestOverlap = overlap;
			}
		}
		return best ? notePitch(melody, best, keyShift) : null;
	});
}

/** A line to draw as points [x, y]; a gap where nobody sings starts a new line. */
export type Polyline = [number, number][];

/**
 * Option D: the original singer's pitch from the melody contour between two song times, at most
 * `points` samples, broken where the contour is silent.
 */
export function contourLines(
	melody: Pick<Melody, 'contour' | 'hopSeconds'>,
	from: number,
	to: number,
	range: PitchRange,
	keyShift = 0,
	points = 400
): Polyline[] {
	const hop = melody.hopSeconds;
	const a = Math.max(0, Math.floor(from / hop));
	const b = Math.min(melody.contour.length, Math.ceil(to / hop));
	const step = Math.max(1, Math.ceil((b - a) / points));
	const lines: Polyline[] = [];
	let line: Polyline = [];
	for (let i = a; i < b; i += step) {
		const c = melody.contour[i];
		if (c === 0) {
			if (line.length > 1) lines.push(line);
			line = [];
			continue;
		}
		line.push([(i * hop - from) / (to - from), pitchY(c / 100 + keyShift, range)]);
	}
	if (line.length > 1) lines.push(line);
	return lines;
}

/** One sung reading as the screens keep it: song time and MIDI pitch (null when silent). */
export interface TracePoint {
	t: number;
	midi: number | null;
}

/**
 * The singer's own line between two song times, folded by octaves toward the note being sung
 * when `octaveFree`, broken at silences and at jumps of more than 50 ms between readings.
 */
export function traceLines(
	points: readonly TracePoint[],
	melody: Pick<Melody, 'notes' | 'tuningCents'>,
	from: number,
	to: number,
	range: PitchRange,
	octaveFree: boolean,
	keyShift = 0,
	/** Height for a sung pitch, as a share of the lane: the semitone rows by default, or a staff. */
	yOf: (midi: number) => number = (midi) => pitchY(midi, range)
): Polyline[] {
	const lines: Polyline[] = [];
	let line: Polyline = [];
	let lastT = -Infinity;
	for (const p of points) {
		if (p.t < from || p.t > to) continue;
		if (p.midi === null || p.t - lastT > 0.05) {
			if (line.length > 1) lines.push(line);
			line = [];
		}
		lastT = p.t;
		if (p.midi === null) continue;
		let midi = p.midi;
		if (octaveFree) {
			const i = firstNoteAfter(melody.notes, p.t);
			const n = melody.notes[i] ?? melody.notes[melody.notes.length - 1];
			if (n) midi = foldToward(midi, notePitch(melody, n, keyShift));
		}
		line.push([(p.t - from) / (to - from), yOf(midi)]);
	}
	if (line.length > 1) lines.push(line);
	return lines;
}

/** How far off the singer is; the screen words it (meterWords in src/lib/client/words.ts). */
export type MeterWord = 'in-tune' | 'touch-high' | 'too-high' | 'touch-low' | 'too-low';

export interface MeterReading {
	/** Where the dot sits: -1 at the bottom (low) to 1 at the top (high), 0 dead on. */
	position: number;
	word: MeterWord;
	inTune: boolean;
}

/**
 * Option E: how far the singer is from the note, for the small higher or lower meter. The
 * meter's ends are three semitones off. `tolerance` is the scoring strictness in cents.
 */
export function meterReading(sung: number, target: number, octaveFree: boolean, tolerance: number): MeterReading {
	const off = centsOff(sung, target, octaveFree);
	const inTune = Math.abs(off) <= tolerance;
	const word: MeterWord = inTune
		? 'in-tune'
		: off > 0
			? off <= 2 * tolerance
				? 'touch-high'
				: 'too-high'
			: off >= -2 * tolerance
				? 'touch-low'
				: 'too-low';
	return { position: Math.max(-1, Math.min(1, off / 300)), word, inTune };
}

/** A stretch with no singing: an intro, a solo or a break, for the band strip under option D. */
export interface Break {
	/** Seconds from `t` until it starts (0 when already in it). */
	startsIn: number;
	/** How long it lasts, in seconds. */
	length: number;
}

/** The next pause in the singing of at least `min` seconds that starts within `within` seconds. */
export function nextBreak(notes: readonly MelodyNote[], t: number, min = 8, within = 30): Break | null {
	let prevEnd = 0;
	for (const n of notes) {
		if (n.start - prevEnd >= min && n.start > t) {
			const startsIn = Math.max(0, prevEnd - t);
			if (startsIn > within) return null;
			return { startsIn, length: n.start - Math.max(prevEnd, t) };
		}
		prevEnd = Math.max(prevEnd, n.end);
	}
	return null;
}

/** Seconds shown on a narrow lane (a screen held upright). It has no row for words, so it keeps 5 s of notes. */
export const LANE_VIEW_NARROW: LaneView = { before: 1.5, after: 3.5 };
/** Lanes narrower than this many pixels use `LANE_VIEW_NARROW` and show no words. Our own pick. */
export const NARROW_LANE_PX = 720;

function narrowLane(widthPx: number): boolean {
	return widthPx > 0 && widthPx < NARROW_LANE_PX;
}

export function laneViewFor(widthPx: number): LaneView {
	return narrowLane(widthPx) ? LANE_VIEW_NARROW : LANE_VIEW;
}

/**
 * Whether a lane this wide has a row for words under its notes. A narrow lane does not: our own
 * measurement (docs/notes-lane.md) found only 8% of words under their own note on a 360 px lane,
 * so the lyrics below the lane show the words there (mockup approved by Trevor, 2026-12-11).
 */
export function laneHasWords(widthPx: number): boolean {
	return !narrowLane(widthPx);
}

/**
 * Fitting the lane's height to the notes near the playhead rather than the whole song, so a
 * phrase fills the lane and one note a step up is a clear step up. Our own picks: the notes on
 * screen plus `ahead` seconds, at least `minSpan` semitones, and notes more than `stray`
 * semitones from the middle note (a wrong octave from the tracker) left out of the fit.
 */
export const FIT = { ahead: 2, minSpan: 12, pad: 1.5, stray: 9, lookAhead: 30 };

/** The height range for the notes around song time `t`. */
export function windowRange(
	melody: Pick<Melody, 'notes' | 'tuningCents'>,
	t: number,
	keyShift = 0,
	view: LaneView = LANE_VIEW
): PitchRange {
	const notes = melody.notes;
	let pick: MelodyNote[] = [];
	for (let i = firstNoteAfter(notes, t - view.before); i < notes.length && notes[i].start < t + view.after + FIT.ahead; i++)
		pick.push(notes[i]);
	// In a break, fit to the next notes to come, so the lane is ready before the singing starts.
	if (!pick.length) {
		const i = firstNoteAfter(notes, t);
		const next = notes[i];
		if (next && next.start < t + FIT.lookAhead) pick = notes.slice(i).filter((n) => n.start < next.start + view.after + FIT.ahead);
	}
	if (!pick.length) return laneRange(melody, keyShift);
	const pitches = pick.map((n) => n.midi).sort((a, b) => a - b);
	const middle = pitches[pitches.length >> 1];
	const kept = pitches.filter((p) => Math.abs(p - middle) <= FIT.stray);
	const shift = melody.tuningCents / 100 + keyShift;
	let low = kept[0] + shift - FIT.pad;
	let high = kept[kept.length - 1] + shift + FIT.pad;
	const short = FIT.minSpan - (high - low);
	if (short > 0) {
		low -= short / 2;
		high += short / 2;
	}
	return { low, high };
}

/**
 * How close, in semitones, the lane's range must come to where it is going to stop easing: a
 * hundredth of a semitone, about a third of a pixel on the tallest lane (380 px over at least 12
 * semitones, `FIT.minSpan`). Our own bound.
 */
export const RANGE_SNAP = 0.01;

/**
 * Moves the lane's range toward `target` over about `seconds`, so a new phrase slides into
 * place instead of the notes jumping (no sudden changes on the stage).
 */
export function easeRange(from: PitchRange, target: PitchRange, dt: number, seconds = 0.8): PitchRange {
	if (dt === 0) return from;
	// A jump in song time (a seek, or the first frame after a pause) goes straight there.
	if (!(dt > 0) || dt > 2) return target;
	// Close enough: the same range, so nothing drawn from it changes. Easing alone never quite
	// arrives, and every note was placed again every frame (thread "Cut Soundstage CPU use per frame").
	if (Math.abs(target.low - from.low) < RANGE_SNAP && Math.abs(target.high - from.high) < RANGE_SNAP) {
		return from.low === target.low && from.high === target.high ? from : target;
	}
	const k = 1 - Math.exp(-dt / seconds);
	return { low: from.low + (target.low - from.low) * k, high: from.high + (target.high - from.high) * k };
}

/** A lyric word on the lane, under the notes it is sung on. */
export interface LaneWord {
	/** The word's place in the song, so a screen keeps the same word in the same element. */
	key: number;
	text: string;
	/** Where the word's text starts, as a share of the lane's width: always when it is sung. */
	x: number;
	/** The same place in song seconds, for a screen that moves the whole row (StaffLane's track). */
	at: number;
	/** Text size, as a share of the usual size: below 1 when the next word starts too soon for it. */
	scale: number;
	/** The most width the text may take, as a share of the lane's width, when even the smallest size runs into the next word; the screen fades out the rest. Null when the word fits. */
	room: number | null;
	state: 'past' | 'now' | 'next';
}

/** Smallest text size for a crowded word, as a share of the usual size. Our own pick: smaller is hard to read across a room. */
export const LANE_WORD_MIN_SCALE = 0.75;

/** A word placed on the lane's one row. */
export interface PlacedWord {
	text: string;
	start: number;
	end: number;
	/** Where the text starts and ends, in song seconds. */
	at: number;
	until: number;
	scale: number;
	/** True when the text is cut where the next word starts. */
	cut: boolean;
}

/** Placements already worked out, per lyrics and character width, so each frame only picks the words in view. */
const placedCache = new WeakMap<object, { perChar: number; words: PlacedWord[] }>();

/**
 * Every word of the song on one row, in song seconds. Each word starts exactly when it is sung, so
 * one crowded word can never make the words after it late. A word whose text needs more room than
 * there is before the next word gets smaller (down to `LANE_WORD_MIN_SCALE`), and if it still does
 * not fit it is cut where the next word starts. Replaces pushing each word after the one before:
 * that push carried on from line to line, and our own measurement (docs/notes-lane.md) found only
 * 42% of words under their own note on a 1,920 px screen. Placed once for the whole song, so a word
 * that leaves the lane never moves the ones after it, and every word stays on one row (Trevor,
 * 2026-12-06: words moving between two rows felt strange).
 */
export function placeLaneWords(lyrics: TimedLyrics, perChar: number): PlacedWord[] {
	const cached = placedCache.get(lyrics);
	if (cached && cached.perChar === perChar) return cached.words;
	const all = lyrics.lines.flatMap((line) => line.words);
	const words = all.map((w, i): PlacedWord => {
		const next = all[i + 1];
		const room = next ? Math.max(0, next.start - w.start) : Infinity;
		const need = (w.text.length + 1) * perChar;
		const scale = need > 0 ? Math.min(1, Math.max(LANE_WORD_MIN_SCALE, room / need)) : 1;
		const cut = need * scale > room;
		return { text: w.text, start: w.start, end: w.end, at: w.start, until: w.start + (cut ? room : need * scale), scale, cut };
	});
	placedCache.set(lyrics, { perChar, words });
	return words;
}

/**
 * The words in view on the lane, each under the notes it is sung on (see `placeLaneWords`).
 * `charShare` is the rough width of one character as a share of the lane (the screen knows its
 * size; this does not).
 */
export function laneWords(lyrics: TimedLyrics | null | undefined, t: number, charShare: number, view: LaneView = LANE_VIEW): LaneWord[] {
	if (!lyrics) return [];
	const span = view.before + view.after;
	const from = t - view.before;
	const out: LaneWord[] = [];
	placeLaneWords(lyrics, charShare * span).forEach((w, key) => {
		if (w.until < from || w.at > from + span) return;
		out.push({
			key,
			text: w.text,
			x: (w.at - from) / span,
			at: w.at,
			scale: w.scale,
			room: w.cut ? (w.until - w.at) / span : null,
			state: w.end <= t ? 'past' : w.start <= t ? 'now' : 'next'
		});
	});
	return out;
}
