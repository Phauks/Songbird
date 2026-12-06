/**
 * The sung melody of a song: what the notes lane draws and what singing is scored against.
 *
 * The Rust processor makes it once per song from the separated vocal stem
 * (`songbird-processor melody`, processor/src/melody.rs) and stores it as `melody.json` in the
 * song package. This file is its TypeScript side: the shape, a checked parser, and small helpers.
 * Pure TypeScript, no DOM.
 */

export interface MelodyNote {
	/** Seconds from the start of the song (the same timeline as the stems and the music video). */
	start: number;
	end: number;
	/** Whole MIDI note number in the song's own tuning. 60 is middle C. */
	midi: number;
	/** A held note (a second or more): steadiness and vibrato count here. */
	long: boolean;
}

export interface Melody {
	version: number;
	/** Which tracker made it. */
	pitchTag: string;
	/** Seconds between contour values. */
	hopSeconds: number;
	/** How far the recording sits from A = 440 Hz, in cents. Note `midi` values are in this tuning. */
	tuningCents: number;
	notes: MelodyNote[];
	/** Pitch every hop as MIDI x 100, or 0 where nobody sings. */
	contour: number[];
	/**
	 * The backing vocals' notes, in the same tuning, when the lead singer was split off. Where two
	 * singers sing at once these are the second singer's notes (singing/two-voices.ts).
	 */
	backing?: MelodyNote[];
}

/** Reads `melody.json` as the processor writes it (snake_case); anything malformed gives null. */
export function parseMelody(value: unknown): Melody | null {
	if (typeof value !== 'object' || value === null) return null;
	const v = value as Record<string, unknown>;
	const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
	if (
		v.version !== 1 ||
		typeof v.pitch_tag !== 'string' ||
		!num(v.hop_seconds) ||
		!((v.hop_seconds as number) > 0) ||
		!num(v.tuning_cents) ||
		!Array.isArray(v.notes) ||
		!Array.isArray(v.contour)
	)
		return null;
	const readNotes = (list: unknown[]): MelodyNote[] | null => {
		const out: MelodyNote[] = [];
		for (const n of list) {
			if (typeof n !== 'object' || n === null) return null;
			const note = n as Record<string, unknown>;
			if (!num(note.start) || !num(note.end) || !Number.isInteger(note.midi) || !((note.end as number) > (note.start as number)))
				return null;
			out.push({ start: note.start as number, end: note.end as number, midi: note.midi as number, long: note.long === true });
		}
		return out;
	};
	const notes = readNotes(v.notes as unknown[]);
	if (!notes) return null;
	// Backing notes are extra: damaged ones are left out, the melody still reads.
	const backing = Array.isArray(v.backing_notes) ? readNotes(v.backing_notes) : null;
	const contour = v.contour as unknown[];
	if (!contour.every((c) => Number.isInteger(c) && (c as number) >= 0 && (c as number) < 12800)) return null;
	return {
		version: 1,
		pitchTag: v.pitch_tag,
		hopSeconds: v.hop_seconds as number,
		tuningCents: v.tuning_cents as number,
		notes,
		contour: contour as number[],
		...(backing ? { backing } : {})
	};
}

export function hzToMidi(hz: number): number {
	return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi: number): number {
	return 440 * 2 ** ((midi - 69) / 12);
}

/** A note's pitch in plain MIDI (A = 440 Hz), with the song's tuning and any key change applied. */
export function notePitch(melody: Pick<Melody, 'tuningCents'>, note: MelodyNote, keyShift = 0): number {
	return note.midi + melody.tuningCents / 100 + keyShift;
}

/** Notes overlapping the window [from, to), for drawing the lane. Notes are sorted by start. */
export function notesBetween(notes: readonly MelodyNote[], from: number, to: number): MelodyNote[] {
	// Binary search for the first note that ends after `from`.
	let lo = 0;
	let hi = notes.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (notes[mid].end <= from) lo = mid + 1;
		else hi = mid;
	}
	const out: MelodyNote[] = [];
	for (let i = lo; i < notes.length && notes[i].start < to; i++) out.push(notes[i]);
	return out;
}

/** Lowest and highest note, so the lane can fit the song's range. */
export function noteRange(notes: readonly MelodyNote[]): { low: number; high: number } | null {
	if (notes.length === 0) return null;
	let low = Infinity;
	let high = -Infinity;
	for (const n of notes) {
		low = Math.min(low, n.midi);
		high = Math.max(high, n.midi);
	}
	return { low, high };
}
