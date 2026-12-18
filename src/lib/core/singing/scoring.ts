/**
 * Scoring a singer against the song's melody, in the spirit of Japanese and Korean karaoke
 * machines.
 *
 * What is scored follows the categories reported for DAM's scoring mode (Seimitsu Saiten): pitch
 * accuracy, rhythm, stability, and vibrato or long notes, plus expression (UtaTen,
 * https://utaten.com/karaoke/point/ ; Nlab, https://nlab.itmedia.co.jp/cont/articles/3272332/).
 * DAM publishes no formula, so everything numeric here (weights, tolerances, the score curve,
 * what counts as vibrato) is our own first design, written to be tuned once real singing is
 * measured. Vibrato limits use the commonly cited 4 to 8 Hz rate for sung vibrato as a guide.
 *
 * Input is the singer's pitch every ~10 ms, already moved onto the song's timeline (mic delay
 * removed, see mic-sync.ts). Pure TypeScript.
 */
import { notePitch, type Melody, type MelodyNote } from './melody.ts';

/** One reading from the singer's mic, on the song's timeline. */
export interface SungFrame {
	/** Song time in seconds. */
	t: number;
	/** MIDI pitch with cents as the fraction, or null when nothing was sung. */
	midi: number | null;
}

/** How close is close enough, in cents either side of the note (100 cents is a semitone). */
export const STRICTNESS = { party: 100, normal: 50, strict: 25 } as const;
export type Strictness = keyof typeof STRICTNESS;

export interface ScoringOptions {
	strictness: Strictness;
	/** Count a note sung an octave (or two) away as in tune, so anyone can sing any song. */
	octaveFree: boolean;
	/** Semitones the backing track was moved (key change); the notes move with it. */
	keyShift: number;
	/**
	 * Song seconds between the singer's frames: the mic's hop times the tempo (Playback.rate), so a
	 * note's frame budget is right at any tempo (second app review, finding 38).
	 */
	hop: number;
	/**
	 * Which parts beside pitch count. A part left out drops from the total and the others share
	 * its weight; pitch always counts (Trevor, 2026-12-03: every step can be turned on and off).
	 */
	parts: ScoreParts;
	/**
	 * In a duet or group, the stretches of song time this singer sings (parts.ts singingRanges).
	 * Only notes that start inside one (or up to 0.15 s before, our allowance for word timing) count,
	 * so nobody loses points for someone else's lines.
	 */
	ranges?: readonly (readonly [number, number])[];
}

export interface ScoreParts {
	timing: boolean;
	steadiness: boolean;
	/** Vibrato and long notes held. */
	bonus: boolean;
}

export const ALL_PARTS: ScoreParts = { timing: true, steadiness: true, bonus: true };

export const DEFAULT_SCORING: ScoringOptions = { strictness: 'normal', octaveFree: true, keyShift: 0, hop: 0.01, parts: ALL_PARTS };

/** Score weights and limits. Our own first guesses (see the header); tune with real singing. */
export const SCORING_RULES = {
	weights: { pitch: 0.7, timing: 0.15, steadiness: 0.15 },
	/** The total is 100 x (weighted sum) ^ curve: a little kinder in the middle, like most machines. */
	curve: 0.6,
	/** Onset within this many seconds of the note counts fully; beyond `timingZero` not at all. */
	timingFull: 0.08,
	timingZero: 0.3,
	/** Notes at least this long count towards steadiness. */
	steadyMinNote: 0.5,
	/** Slow drift (cents, standard deviation) that still counts as fully steady, and as not at all. */
	driftFull: 15,
	driftZero: 60,
	/** Window that separates slow drift from vibrato, in seconds. */
	driftWindow: 0.25,
	vibratoHz: [4.5, 8] as const,
	vibratoCents: [15, 150] as const,
	/** Vibrato shorter than this is not counted (seconds). */
	vibratoMin: 0.5,
	/** Points per second of vibrato, and the most it can add. */
	vibratoBonusPerSecond: 0.4,
	vibratoBonusMax: 2,
	/** A long note held in tune (this share of its length) adds this, up to the max. */
	longHeldShare: 0.8,
	longNoteBonus: 0.25,
	longNoteBonusMax: 1,
	/** A note sung in tune for this share of its length keeps a streak going. */
	streakShare: 0.7
};

export interface NoteResult {
	/** Frames the note lasts, on the singer's frame grid. */
	frames: number;
	/** Frames sung in tune. */
	hits: number;
	/** Seconds the singer came in early (negative) or late (positive), or null if never in tune. */
	onset: number | null;
	/** Slow drift on a held note, in cents (standard deviation), or null for short notes. */
	drift: number | null;
	vibratoSeconds: number;
}

export interface ScoreBreakdown {
	/** 0 to 100, three decimals, like the machines show. */
	total: number;
	/** Shares from 0 to 1. */
	pitch: number;
	timing: number;
	steadiness: number;
	/** Bonus points already in `total`. */
	bonus: number;
	vibratoSeconds: number;
	longNotes: number;
	longNotesHeld: number;
	notesInTune: number;
	notes: NoteResult[];
}

/** What the stage draws for each frame as it arrives. */
export interface FrameJudgement {
	t: number;
	midi: number | null;
	/** The note being sung at that moment, by index, or null between notes. */
	note: number | null;
	/** In tune with that note; null between notes or when silent. */
	hit: boolean | null;
}

/** Cents from the target, folded to the nearest octave when `octaveFree`. */
export function centsOff(sung: number, target: number, octaveFree: boolean): number {
	let off = (sung - target) * 100;
	if (octaveFree) off -= 1200 * Math.round(off / 1200);
	return off;
}

/** Index of the note sounding at time t, or -1. Notes are sorted and do not overlap. */
export function noteAt(notes: readonly MelodyNote[], t: number): number {
	let lo = 0;
	let hi = notes.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (notes[mid].end <= t) lo = mid + 1;
		else if (notes[mid].start > t) hi = mid - 1;
		else return mid;
	}
	return -1;
}

function movingAverage(v: readonly number[], half: number): number[] {
	const out: number[] = [];
	for (let i = 0; i < v.length; i++) {
		let s = 0;
		let n = 0;
		for (let k = Math.max(0, i - half); k <= Math.min(v.length - 1, i + half); k++) {
			s += v[k];
			n++;
		}
		out.push(s / n);
	}
	return out;
}

/**
 * Seconds of vibrato in a run of pitches (cents, one every `hop`): the wobble left after a
 * moving average, counted where at least four half-cycles in a row fit the rate and depth limits.
 */
export function vibratoSeconds(cents: readonly number[], hop: number, rules = SCORING_RULES): number {
	if (cents.length < 8) return 0;
	const wobble = movingAverage(cents, Math.round(rules.driftWindow / hop / 2));
	const r = cents.map((c, i) => c - wobble[i]);
	// Half-cycles between sign changes, ignoring tiny wiggles (hysteresis of 5 cents).
	const halves: { len: number; peak: number }[] = [];
	let sign = 0;
	let start = 0;
	let peak = 0;
	for (let i = 0; i < r.length; i++) {
		const s = r[i] > 5 ? 1 : r[i] < -5 ? -1 : 0;
		peak = Math.max(peak, Math.abs(r[i]));
		if (s !== 0 && s !== sign) {
			if (sign !== 0) halves.push({ len: (i - start) * hop, peak });
			sign = s;
			start = i;
			peak = Math.abs(r[i]);
		}
	}
	const [fLow, fHigh] = rules.vibratoHz;
	const [cLow, cHigh] = rules.vibratoCents;
	const ok = (h: { len: number; peak: number }) =>
		h.len >= 1 / (2 * fHigh) && h.len <= 1 / (2 * fLow) && h.peak >= cLow / 2 && h.peak <= cHigh;
	let total = 0;
	let run = 0;
	let runLen = 0;
	for (const h of [...halves, { len: 0, peak: 0 }]) {
		if (ok(h)) {
			run++;
			runLen += h.len;
		} else {
			if (run >= 4 && runLen >= rules.vibratoMin) total += runLen;
			run = 0;
			runLen = 0;
		}
	}
	return total;
}

/** Whether each note counts for a singer with these ranges: its start is inside one (all notes without ranges). */
export function countedNotes(notes: readonly MelodyNote[], ranges: ScoringOptions['ranges']): boolean[] {
	return notes.map((n) => !ranges || ranges.some(([from, to]) => n.start >= from - 0.15 && n.start < to));
}

/**
 * One singer, one song. Push frames as they arrive (from a phone or the laptop mic); ask for
 * `live` to show a running score and `result` at the end.
 */
export class ScoreSession {
	readonly options: ScoringOptions;
	private readonly notes: readonly MelodyNote[];
	private readonly targets: number[];
	/** Whether each melody note counts for this singer (all of them unless `ranges` is set). */
	private counted: boolean[];
	private readonly tolerance: number;
	/** Frames sorted by time. */
	private frames: SungFrame[] = [];
	private sorted = true;

	constructor(
		melody: Pick<Melody, 'notes' | 'tuningCents'>,
		options: Partial<ScoringOptions> = {},
		private readonly rules = SCORING_RULES
	) {
		this.options = { ...DEFAULT_SCORING, ...options };
		this.notes = melody.notes;
		const ranges = this.options.ranges;
		// Note indices stay those of the full melody; notes outside the singer's ranges are skipped.
		this.counted = countedNotes(this.notes, ranges);
		this.targets = melody.notes.map((n) => notePitch(melody, n, this.options.keyShift));
		this.tolerance = STRICTNESS[this.options.strictness];
	}

	/** The tempo changed mid-song: frames now come this many song seconds apart (ScoringOptions.hop). */
	setHop(hop: number): void {
		(this.options as ScoringOptions).hop = hop;
	}

	/**
	 * Changes which stretches of the song this singer is scored on (the host changed the parts or
	 * who sings mid-song). Every frame is kept, so results count the new notes from the start.
	 */
	setRanges(ranges: ScoringOptions['ranges']): void {
		(this.options as ScoringOptions).ranges = ranges;
		this.counted = countedNotes(this.notes, ranges);
	}

	push(frames: readonly SungFrame[]): FrameJudgement[] {
		const out: FrameJudgement[] = [];
		for (const f of frames) {
			if (!Number.isFinite(f.t)) continue;
			const last = this.frames[this.frames.length - 1];
			if (last && f.t < last.t) this.sorted = false;
			this.frames.push({ t: f.t, midi: f.midi });
			const found = noteAt(this.notes, f.t);
			const i = found >= 0 && this.counted[found] ? found : -1;
			out.push({
				t: f.t,
				midi: f.midi,
				note: i < 0 ? null : i,
				hit: i < 0 || f.midi === null ? null : this.inTune(f.midi, i)
			});
		}
		return out;
	}

	private inTune(midi: number, note: number): boolean {
		return Math.abs(centsOff(midi, this.targets[note], this.options.octaveFree)) <= this.tolerance;
	}

	/** Every frame received so far, in time order (a copy), for learning the singer's voice. */
	sungFrames(): SungFrame[] {
		return [...this.ordered()];
	}

	private ordered(): SungFrame[] {
		if (!this.sorted) {
			this.frames.sort((a, b) => a.t - b.t);
			this.sorted = true;
		}
		return this.frames;
	}

	/** Frames with t in [from, to). */
	private between(from: number, to: number): SungFrame[] {
		const f = this.ordered();
		let lo = 0;
		let hi = f.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (f[mid].t < from) lo = mid + 1;
			else hi = mid;
		}
		const out: SungFrame[] = [];
		for (let i = lo; i < f.length && f[i].t < to; i++) out.push(f[i]);
		return out;
	}

	private noteResult(i: number): NoteResult {
		const note = this.notes[i];
		const hop = this.options.hop;
		const rules = this.rules;
		const frames = Math.max(1, Math.round((note.end - note.start) / hop));
		const inside = this.between(note.start, note.end);
		const hits = Math.min(frames, inside.filter((f) => f.midi !== null && this.inTune(f.midi, i)).length);

		// Onset: the first in-tune frame near the note's start, not reaching back into the last note.
		const prevEnd = i > 0 ? this.notes[i - 1].end : -Infinity;
		const near = this.between(Math.max(note.start - rules.timingZero, prevEnd), Math.min(note.start + rules.timingZero, note.end));
		const first = near.find((f) => f.midi !== null && this.inTune(f.midi, i));
		const onset = first ? first.t - note.start : null;

		let drift: number | null = null;
		let vib = 0;
		if (note.end - note.start >= rules.steadyMinNote) {
			const cents = inside
				.filter((f): f is SungFrame & { midi: number } => f.midi !== null)
				.map((f) => centsOff(f.midi, this.targets[i], this.options.octaveFree));
			if (cents.length >= frames / 2) {
				const slow = movingAverage(cents, Math.round(rules.driftWindow / hop / 2));
				const mean = slow.reduce((a, b) => a + b, 0) / slow.length;
				drift = Math.sqrt(slow.reduce((a, b) => a + (b - mean) ** 2, 0) / slow.length);
				vib = vibratoSeconds(cents, hop, rules);
			}
		}
		return { frames, hits, onset, drift, vibratoSeconds: vib };
	}

	/** The score over the notes that have finished by song time `upTo` (all notes when omitted). */
	result(upTo = Infinity): ScoreBreakdown {
		const rules = this.rules;
		const kept = this.notes.flatMap((n, i) => (this.counted[i] && n.end <= upTo ? [i] : []));
		const notes = kept.map((i) => this.noteResult(i));
		const frames = notes.reduce((a, n) => a + n.frames, 0);
		const hits = notes.reduce((a, n) => a + n.hits, 0);
		const pitch = frames ? hits / frames : 0;

		const timingOf = (o: number) =>
			Math.max(0, Math.min(1, (rules.timingZero - Math.abs(o)) / (rules.timingZero - rules.timingFull)));
		// Notes never sung in tune have no onset; they count as late so silence cannot score well.
		const timing = notes.length ? notes.reduce((a, n) => a + (n.onset === null ? 0 : timingOf(n.onset)), 0) / notes.length : 0;

		const held = notes.filter((n) => n.drift !== null);
		const steadyOf = (d: number) => Math.max(0, Math.min(1, (rules.driftZero - d) / (rules.driftZero - rules.driftFull)));
		const steadiness = held.length ? held.reduce((a, n) => a + steadyOf(n.drift as number), 0) / held.length : pitch;

		const vibrato = notes.reduce((a, n) => a + n.vibratoSeconds, 0);
		const longIdx = kept.flatMap((noteIndex, k) => (this.notes[noteIndex].long ? [k] : []));
		const longHeld = longIdx.filter((i) => notes[i].hits >= rules.longHeldShare * notes[i].frames).length;
		const parts = this.options.parts;
		const bonus = parts.bonus
			? Math.min(rules.vibratoBonusMax, vibrato * rules.vibratoBonusPerSecond) +
				Math.min(rules.longNoteBonusMax, longHeld * rules.longNoteBonus)
			: 0;

		// Parts left out give their weight to the rest, so a perfect singer still reaches 100.
		const w = { pitch: rules.weights.pitch, timing: parts.timing ? rules.weights.timing : 0, steadiness: parts.steadiness ? rules.weights.steadiness : 0 };
		const raw = (w.pitch * pitch + w.timing * timing + w.steadiness * steadiness) / (w.pitch + w.timing + w.steadiness);
		const total = notes.length ? Math.min(100, Math.max(0, 100 * raw ** rules.curve + bonus)) : 0;
		return {
			total: Math.round(total * 1000) / 1000,
			pitch,
			timing,
			steadiness,
			bonus: Math.round(bonus * 1000) / 1000,
			vibratoSeconds: vibrato,
			longNotes: longIdx.length,
			longNotesHeld: longHeld,
			notesInTune: notes.filter((n) => n.hits >= rules.streakShare * n.frames).length,
			notes
		};
	}

	/** Notes in tune in a row, counting back from the last note finished by `upTo`. */
	streak(upTo: number): number {
		let n = 0;
		for (let i = this.notes.length - 1; i >= 0; i--) {
			if (this.notes[i].end > upTo || !this.counted[i]) continue;
			const r = this.noteResult(i);
			if (r.hits < this.rules.streakShare * r.frames) break;
			n++;
		}
		return n;
	}

	/** Share of note time sung in tune between two song times: one bar per lyric line on the score card. */
	shareBetween(from: number, to: number): number {
		let frames = 0;
		let hits = 0;
		this.notes.forEach((n, i) => {
			if (this.counted[i] && n.start >= from && n.start < to) {
				const r = this.noteResult(i);
				frames += r.frames;
				hits += r.hits;
			}
		});
		return frames ? hits / frames : 0;
	}
}
