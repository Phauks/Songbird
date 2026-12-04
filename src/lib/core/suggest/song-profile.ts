/**
 * A song's vocal profile: where its singing sits, worked out once from `melody.json`.
 *
 * Song suggestions (docs/suggestions.md) compare this with a singer's voice to predict how well
 * they would sing the song. Our own design; the reason for looking at where singing time piles
 * up (tessitura) and not only the extremes is Titze's work on tessitura:
 * https://www.vocology.utah.edu/_resources/documents/quantifying_tessitura_titze.pdf
 *
 * Pitches are whole MIDI notes in plain A = 440 Hz tuning (the song's own tuning applied), the
 * same scale the live mic frames use, so a song and a singer can be compared directly.
 * Pure TypeScript, no DOM.
 */

import { notePitch, type Melody, type MelodyNote } from '../singing/melody.ts';

export const SONG_PROFILE_VERSION = 1;

/** Seconds per whole MIDI note. */
export type PitchSeconds = Record<number, number>;

/** One singer's line: the whole song, or one part of a duet. */
export interface VocalLine {
	/** Seconds of singing at each note. */
	pitchTime: PitchSeconds;
	/** Seconds of long (held) notes at each note: the ones that tire a voice. */
	longTime: PitchSeconds;
	/** Total seconds of singing. */
	seconds: number;
	/** 5th and 95th percentile of singing time, so one ad-lib does not set the range. */
	low: number;
	high: number;
	/** Where most of the singing sits: the duration-weighted median and middle 80%. */
	tessitura: { median: number; low: number; high: number };
}

/** Where a profile came from: measured notes, or a guess for a song nobody has processed. */
export type ProfileSource = 'melody' | 'artist' | 'voice-type';

export interface SongVocalProfile extends VocalLine {
	version: number;
	source: ProfileSource;
	/** The pitch tracker that made the notes (Melody.pitchTag), so a new tracker marks it stale. */
	pitchTag: string | null;
	/** Notes per second of singing: fast songs are harder to score well. */
	notesPerSecond: number;
	/** Duet parts, when the lyrics say which lines each singer takes: index 0 and 1. */
	parts?: [VocalLine, VocalLine];
}

/** A stretch of the song sung by one duet part, or by both. From the timed lyrics' `part`. */
export interface PartSpan {
	start: number;
	end: number;
	part: 0 | 1 | 'both';
}

/** The `q` quantile (0 to 1) of a seconds-per-note table, as a whole note. */
export function quantile(table: PitchSeconds, q: number): number | null {
	const keys = Object.keys(table)
		.map(Number)
		.filter((k) => table[k] > 0)
		.sort((a, b) => a - b);
	if (keys.length === 0) return null;
	const total = keys.reduce((a, k) => a + table[k], 0);
	let run = 0;
	for (const k of keys) {
		run += table[k];
		if (run >= q * total - 1e-9) return k;
	}
	return keys[keys.length - 1];
}

function add(table: PitchSeconds, pitch: number, seconds: number): void {
	table[pitch] = (table[pitch] ?? 0) + seconds;
}

/** Builds a line's percentiles from its tables. Null when there is no singing at all. */
export function lineFrom(pitchTime: PitchSeconds, longTime: PitchSeconds): VocalLine | null {
	const seconds = Object.values(pitchTime).reduce((a, b) => a + b, 0);
	if (seconds <= 0) return null;
	const at = (q: number) => quantile(pitchTime, q) as number;
	return {
		pitchTime,
		longTime,
		seconds,
		low: at(0.05),
		high: at(0.95),
		tessitura: { median: at(0.5), low: at(0.1), high: at(0.9) }
	};
}

function lineOf(melody: Pick<Melody, 'tuningCents'>, notes: readonly MelodyNote[]): VocalLine | null {
	const pitchTime: PitchSeconds = {};
	const longTime: PitchSeconds = {};
	for (const n of notes) {
		const seconds = n.end - n.start;
		if (!(seconds > 0)) continue;
		const p = Math.round(notePitch(melody, n));
		add(pitchTime, p, seconds);
		if (n.long) add(longTime, p, seconds);
	}
	return lineFrom(pitchTime, longTime);
}

/** Which part sings the note: the span holding the note's middle; notes outside every span go to both. */
function partOf(note: MelodyNote, spans: readonly PartSpan[]): 0 | 1 | 'both' {
	const mid = (note.start + note.end) / 2;
	return spans.find((s) => mid >= s.start && mid < s.end)?.part ?? 'both';
}

/**
 * Duet part spans from the stretches each of two singers sings (parts.ts singingRanges): time
 * only one sings is theirs, time both sing is 'both'.
 */
export function spansFromRanges(a: readonly (readonly [number, number])[], b: readonly (readonly [number, number])[]): PartSpan[] {
	const cuts = [...new Set([...a, ...b].flat())].sort((x, y) => x - y);
	const inside = (ranges: typeof a, t: number) => ranges.some(([from, to]) => t >= from && t < to);
	const out: PartSpan[] = [];
	for (let i = 0; i + 1 < cuts.length; i++) {
		const mid = (cuts[i] + cuts[i + 1]) / 2;
		const inA = inside(a, mid);
		const inB = inside(b, mid);
		if (!inA && !inB) continue;
		const part: PartSpan['part'] = inA && inB ? 'both' : inA ? 0 : 1;
		const last = out[out.length - 1];
		if (last && last.part === part && last.end === cuts[i]) last.end = cuts[i + 1];
		else out.push({ start: cuts[i], end: cuts[i + 1], part });
	}
	return out;
}

/**
 * The profile of a processed song. `parts` (from the timed lyrics) adds a line per duet part;
 * notes sung by both count in both. Null when the melody has no notes.
 */
export function songProfile(
	melody: Pick<Melody, 'notes' | 'tuningCents' | 'pitchTag'>,
	parts?: readonly PartSpan[]
): SongVocalProfile | null {
	const whole = lineOf(melody, melody.notes);
	if (!whole) return null;
	const profile: SongVocalProfile = {
		...whole,
		version: SONG_PROFILE_VERSION,
		source: 'melody',
		pitchTag: melody.pitchTag,
		notesPerSecond: melody.notes.length / whole.seconds
	};
	if (parts && parts.some((s) => s.part !== 'both')) {
		const of = (want: 0 | 1) =>
			lineOf(
				melody,
				melody.notes.filter((n) => {
					const p = partOf(n, parts);
					return p === want || p === 'both';
				})
			);
		const a = of(0);
		const b = of(1);
		if (a && b) profile.parts = [a, b];
	}
	return profile;
}

/**
 * A rough profile for an unprocessed song from processed songs by the same artist: their
 * singing time added up, each song weighted equally. Our own cold-start guess.
 */
export function profileFromArtist(songs: readonly SongVocalProfile[]): SongVocalProfile | null {
	const measured = songs.filter((s) => s.source === 'melody');
	if (measured.length === 0) return null;
	const pitchTime: PitchSeconds = {};
	const longTime: PitchSeconds = {};
	for (const s of measured) {
		for (const [k, v] of Object.entries(s.pitchTime)) add(pitchTime, Number(k), v / s.seconds);
		for (const [k, v] of Object.entries(s.longTime)) add(longTime, Number(k), v / s.seconds);
	}
	const line = lineFrom(pitchTime, longTime);
	if (!line) return null;
	return {
		...line,
		version: SONG_PROFILE_VERSION,
		source: 'artist',
		pitchTag: null,
		notesPerSecond: measured.reduce((a, s) => a + s.notesPerSecond, 0) / measured.length
	};
}

/**
 * Typical ranges by voice type, as MIDI notes (60 is middle C). Wikidata's P412 ("voice type")
 * values. Soprano to bass from Wikipedia's "Vocal range" (https://en.wikipedia.org/wiki/Vocal_range):
 * soprano C4 to C6, mezzo-soprano A3 to A5, contralto F3 to F5, tenor C3 to C5, baritone A2 to
 * A4, bass E2 to E4. Countertenor G3 to E5 is our own approximation.
 */
export const VOICE_TYPE_RANGES = {
	soprano: [60, 84],
	'mezzo-soprano': [57, 81],
	contralto: [53, 77],
	countertenor: [55, 76],
	tenor: [48, 72],
	baritone: [45, 69],
	bass: [40, 64]
} as const satisfies Record<string, readonly [number, number]>;

export type VoiceType = keyof typeof VOICE_TYPE_RANGES;

/**
 * A very rough profile from the lead singer's voice type: a minute of singing spread evenly over
 * the middle 60% of the type's range, no long notes. Places the octave, not the song. Our guess.
 */
export function profileFromVoiceType(type: VoiceType): SongVocalProfile {
	const [lo, hi] = VOICE_TYPE_RANGES[type];
	const from = Math.round(lo + 0.2 * (hi - lo));
	const to = Math.round(hi - 0.2 * (hi - lo));
	const pitchTime: PitchSeconds = {};
	for (let p = from; p <= to; p++) pitchTime[p] = 60 / (to - from + 1);
	return {
		...(lineFrom(pitchTime, {}) as VocalLine),
		version: SONG_PROFILE_VERSION,
		source: 'voice-type',
		pitchTag: null,
		notesPerSecond: 2
	};
}
