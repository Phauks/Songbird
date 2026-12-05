/**
 * The notes lane drawn on a music staff (Trevor, 2026-12-05: "could we just integrate music
 * lines?"): the song's key, each note's place on the staff with its sharp or flat, and the notes
 * tidied to the song's beat so they read like sheet music rather than a pitch trace.
 *
 * Staff positions follow standard notation: one step per letter (C D E F G A B), lines and spaces
 * alternating, the treble staff's lines on E4 G4 B4 D5 F5. Pure TypeScript.
 */
import type { MelodyNote } from './melody.ts';

/**
 * Key profiles from Krumhansl and Kessler (1982), as used by the Krumhansl-Schmuckler key
 * finder (Krumhansl, "Cognitive Foundations of Musical Pitch", 1990): how well each of the 12
 * pitch classes fits a major or minor key, starting at the tonic.
 */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export interface Key {
	/** Pitch class of the tonic, 0 = C. */
	tonic: number;
	minor: boolean;
	/** Sharps (positive) or flats (negative) in the key signature, -6 to 6. */
	fifths: number;
}

function correlation(a: readonly number[], b: readonly number[]): number {
	const n = a.length;
	const ma = a.reduce((s, x) => s + x, 0) / n;
	const mb = b.reduce((s, x) => s + x, 0) / n;
	let num = 0;
	let da = 0;
	let db = 0;
	for (let i = 0; i < n; i++) {
		num += (a[i] - ma) * (b[i] - mb);
		da += (a[i] - ma) ** 2;
		db += (b[i] - mb) ** 2;
	}
	return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Sharps or flats for a major key on each tonic; F sharp major is written as G flat (6 flats). */
const MAJOR_FIFTHS = [0, -5, 2, -3, 4, -1, -6, 1, -4, 3, -2, 5];

/** The song's key from how long each pitch class is sung (Krumhansl-Schmuckler). */
export function songKey(notes: readonly Pick<MelodyNote, 'start' | 'end' | 'midi'>[]): Key {
	const weight = new Array(12).fill(0);
	for (const n of notes) weight[((n.midi % 12) + 12) % 12] += n.end - n.start;
	let best: Key = { tonic: 0, minor: false, fifths: 0 };
	let bestScore = -Infinity;
	for (let tonic = 0; tonic < 12; tonic++)
		for (const minor of [false, true]) {
			const profile = minor ? MINOR : MAJOR;
			const rotated = weight.map((_, pc) => weight[(pc + tonic) % 12]);
			const score = correlation(rotated, profile);
			if (score > bestScore) {
				bestScore = score;
				// A minor key shares its signature with the major key three semitones up.
				best = { tonic, minor, fifths: MAJOR_FIFTHS[minor ? (tonic + 3) % 12 : tonic] };
			}
		}
	return best;
}

export type Accidental = 'sharp' | 'flat' | 'natural' | null;

export interface StaffPlace {
	/** Letter steps from middle C (C4 = 0, D4 = 1, C5 = 7). */
	step: number;
	/** The sign to draw before the note, when the key signature does not already give it. */
	accidental: Accidental;
	/** How the note is raised (1, sharp) or lowered (-1, flat) from its letter, whatever the key. */
	alter: -1 | 0 | 1;
}

/** Letter (0 = C ... 6 = B) and its natural pitch class. */
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
/** Letters the key signature changes, in the order sharps and flats are added. */
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

/** How the key signature changes each letter: +1 sharp, -1 flat, 0 natural. */
export function signature(fifths: number): number[] {
	const out = new Array(7).fill(0);
	if (fifths > 0) for (let i = 0; i < fifths; i++) out[SHARP_ORDER[i]] = 1;
	if (fifths < 0) for (let i = 0; i < -fifths; i++) out[FLAT_ORDER[i]] = -1;
	return out;
}

/**
 * Where a whole MIDI note sits on the staff in this key: a pitch the key holds takes its letter
 * with no sign; any other is spelled with a sharp in sharp keys (and C major) or a flat in flat
 * keys.
 */
export function staffPlace(midi: number, key: Pick<Key, 'fifths'>): StaffPlace {
	const sig = signature(key.fifths);
	const pc = ((midi % 12) + 12) % 12;
	const octave = Math.floor(midi / 12) - 5; // MIDI 60 is C4, our step 0
	// Every spelling of this pitch: a letter and how far it is raised or lowered.
	const spellings: { letter: number; alter: number }[] = [];
	for (let letter = 0; letter < 7; letter++)
		for (const alter of [0, 1, -1]) if ((NATURAL[letter] + alter + 12) % 12 === pc) spellings.push({ letter, alter });
	const pick =
		// The key holds it: no sign.
		spellings.find((s) => s.alter === sig[s.letter]) ??
		// A plain letter the key signature alters: a natural sign.
		spellings.find((s) => s.alter === 0) ??
		// Otherwise a sharp in sharp keys and C major, a flat in flat keys.
		spellings.find((s) => s.alter === (key.fifths >= 0 ? 1 : -1)) ??
		spellings[0];
	// B sharp and C flat belong to the octave next door.
	const wrap = NATURAL[pick.letter] + pick.alter < 0 ? 1 : NATURAL[pick.letter] + pick.alter > 11 ? -1 : 0;
	const accidental: Accidental = pick.alter === sig[pick.letter] ? null : pick.alter === 0 ? 'natural' : pick.alter > 0 ? 'sharp' : 'flat';
	return { step: (octave + wrap) * 7 + pick.letter, accidental, alter: pick.alter as -1 | 0 | 1 };
}

export type Clef = 'treble' | 'treble8';

/**
 * Treble clef, or treble with an 8 below (sounding an octave lower, as for most men's parts)
 * when the tune's middle note is below middle C. That cut-off is our own pick.
 */
export function clefFor(notes: readonly Pick<MelodyNote, 'midi'>[]): Clef {
	if (!notes.length) return 'treble';
	const sorted = notes.map((n) => n.midi).sort((a, b) => a - b);
	return sorted[sorted.length >> 1] < 60 ? 'treble8' : 'treble';
}

/** Treble staff lines, as steps from middle C: E4 G4 B4 D5 F5. */
export const STAFF_LINES = [2, 4, 6, 8, 10];

/** A note's step as drawn: an octave up for the treble-8 clef. */
export function drawnStep(place: StaffPlace, clef: Clef): number {
	return clef === 'treble8' ? place.step + 7 : place.step;
}

/** Short lines a note above or below the staff needs, as steps (always lines, so even steps). */
export function ledgerLines(step: number): number[] {
	const out: number[] = [];
	for (let s = 0; s >= step; s -= 2) out.push(s);
	for (let s = 12; s <= step; s += 2) out.push(s);
	return out;
}

/** Beat parts the notes are snapped to: 4 means sixteenth notes in 4/4. Our own pick. */
export const GRID_PER_BEAT = 4;

/**
 * Snaps notes to the song's beat, so they start and end where sheet music would put them. Each
 * beat is cut into `perBeat` parts; a note's start and end move to the nearest part, a note that
 * ends up shorter than one part is given to its longer neighbour, and two notes that land on the
 * same start keep the longer. Notes outside the beats are left as they are.
 */
export function snapToBeats(notes: readonly MelodyNote[], beats: readonly number[], perBeat = GRID_PER_BEAT): MelodyNote[] {
	if (beats.length < 2 || !notes.length) return notes.slice();
	const grid: number[] = [];
	for (let i = 0; i + 1 < beats.length; i++) {
		const step = (beats[i + 1] - beats[i]) / perBeat;
		for (let k = 0; k < perBeat; k++) grid.push(beats[i] + k * step);
	}
	grid.push(beats[beats.length - 1]);
	const nearest = (t: number): number => {
		let lo = 0;
		let hi = grid.length - 1;
		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1;
			if (grid[mid] <= t) lo = mid;
			else hi = mid;
		}
		return t - grid[lo] <= grid[hi] - t ? lo : hi;
	};
	const first = grid[0];
	const last = grid[grid.length - 1];
	type Snapped = { a: number; b: number; note: MelodyNote; length: number };
	const snapped: Snapped[] = [];
	const kept: MelodyNote[] = [];
	for (const n of notes) {
		if (n.end <= first || n.start >= last) {
			kept.push(n);
			continue;
		}
		snapped.push({ a: nearest(n.start), b: nearest(n.end), note: n, length: n.end - n.start });
	}
	// Too short for one grid part: the note goes, and the neighbour it touches takes its time.
	const out: Snapped[] = [];
	for (const s of snapped) {
		const prev = out[out.length - 1];
		if (s.b <= s.a) {
			if (prev && prev.b >= s.a - 1 && prev.length >= s.length) prev.b = Math.max(prev.b, s.a);
			continue;
		}
		if (prev && s.a < prev.b) {
			if (s.a <= prev.a) {
				// Same start: keep the longer note.
				if (s.length > prev.length) out[out.length - 1] = s;
				continue;
			}
			prev.b = s.a;
		}
		out.push(s);
	}
	const result = out.map((s) => ({ ...s.note, start: grid[s.a], end: grid[s.b], long: s.note.long }));
	return [...kept, ...result].sort((x, y) => x.start - y.start);
}

/** Steps the staff lane shows at most, low to high: from A3 (three ledger lines below) to E6. Our own pick. */
export const STAFF_VIEW = { low: -5, high: 16 };

/** Share of notes at each end left out when fitting the staff to a song, so one stray note does not shrink it. Our own pick. */
const VIEW_STRAY = 0.02;

/**
 * Steps to show for this song: the staff itself with room for the clef (three steps above the top
 * line, three below the bottom line), widened to
 * the song's range (less the rare stray note at each end) and kept inside STAFF_VIEW. Fixed for
 * the whole song, so the lines never move while singing.
 */
export function staffView(notes: readonly Pick<MelodyNote, 'midi'>[], key: Pick<Key, 'fifths'>, clef: Clef): { low: number; high: number } {
	const steps = notes.map((n) => drawnStep(staffPlace(n.midi, key), clef)).sort((a, b) => a - b);
	let low = STAFF_LINES[0] - 3;
	let high = STAFF_LINES[STAFF_LINES.length - 1] + 2;
	if (steps.length) {
		low = Math.min(low, steps[Math.floor(steps.length * VIEW_STRAY)] - 1);
		high = Math.max(high, steps[Math.ceil(steps.length * (1 - VIEW_STRAY)) - 1] + 1);
	}
	return { low: Math.max(STAFF_VIEW.low, low), high: Math.min(STAFF_VIEW.high, high) };
}

/** A note shorter than this that runs straight into a note next to it is a slide, not a note. Our own pick. */
export const SLIDE_SECONDS = 0.15;

/**
 * A note shorter than this that opens a sung stretch and runs into a longer note one or two
 * semitones away is the singer sliding into that note. On the Children's Song Dataset (50 songs
 * with hand-aligned sheet music) these were a quarter of the bars not in the sheet music. Our own
 * measurement and pick.
 */
export const GLIDE_SECONDS = 0.25;

/**
 * Gaps between notes up to this long are drawn closed: they are consonants and quick breaths, and
 * sheet music writes the notes on either side as one run. Our own measurement: on the Children's
 * Song Dataset this cut the time a written note shows no bar from 13% to 6%, and the share of
 * written notes with the right bar at their middle went from 89% to 92% (on vocadito, notes
 * covered went from 92% to 97%).
 */
export const LEGATO_GAP = 0.2;

/** The notes with short gaps closed (`LEGATO_GAP`), for drawing. */
export function legato<T extends Pick<MelodyNote, 'start' | 'end'>>(notes: readonly T[], gap = LEGATO_GAP): T[] {
	return notes.map((n, i) => {
		const next = notes[i + 1];
		return next && next.start > n.end && next.start - n.end <= gap ? { ...n, end: next.start } : n;
	});
}

export interface StaffNote {
	index: number;
	/** Left edge and width as shares of the lane, as on the bars lane. */
	x: number;
	w: number;
	/** Steps from middle C as drawn (an octave up under the treble-8 clef), kept inside the view. */
	step: number;
	accidental: Accidental;
	/** Raised (1) or lowered (-1) from its letter, whatever the key. */
	alter: -1 | 0 | 1;
	/** Ledger lines it needs, as steps. */
	ledgers: number[];
	/** A quick slide into or out of a neighbour: drawn thin, so it does not read as a note. */
	slide: boolean;
	/** Being sung now, already sung, or still to come. */
	state: 'past' | 'now' | 'next';
}

/**
 * The staff lane's notes between `from` and `to` seconds, with their places on the staff in the
 * song's key. Bar lines come from the song's downbeats.
 */
export function staffLayout(
	notes: readonly MelodyNote[],
	t: number,
	from: number,
	to: number,
	key: Pick<Key, 'fifths'>,
	clef: Clef,
	downbeats: readonly number[] = [],
	view: { low: number; high: number } = STAFF_VIEW
): { notes: StaffNote[]; bars: number[] } {
	const span = to - from;
	const out: StaffNote[] = [];
	for (let i = 0; i < notes.length; i++) {
		const n = notes[i];
		if (n.end <= from || n.start >= to) continue;
		const place = staffPlace(n.midi, key);
		const step = Math.max(view.low, Math.min(view.high, drawnStep(place, clef)));
		const prev = notes[i - 1];
		const next = notes[i + 1];
		const length = n.end - n.start;
		const touches = (o: MelodyNote | undefined) =>
			!!o && Math.abs(o.midi - n.midi) <= 4 && (Math.abs(o.start - n.end) < 0.04 || Math.abs(n.start - o.end) < 0.04) && o.end - o.start > length;
		const opens = !prev || n.start - prev.end > 0.05;
		const glide =
			length < GLIDE_SECONDS && opens && !!next && next.start - n.end <= 0.05 && next.end - next.start > length && next.midi !== n.midi && Math.abs(next.midi - n.midi) <= 2;
		out.push({
			index: i,
			x: (n.start - from) / span,
			w: (n.end - n.start) / span,
			step,
			accidental: place.accidental,
			alter: place.alter,
			ledgers: ledgerLines(step),
			slide: (length < SLIDE_SECONDS && (touches(prev) || touches(next))) || glide,
			state: n.end <= t ? 'past' : n.start <= t ? 'now' : 'next'
		});
	}
	const bars = downbeats.filter((d) => d >= from && d <= to).map((d) => (d - from) / span);
	return { notes: out, bars };
}
