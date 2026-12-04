/**
 * A singer's voice as Songbird has heard it: for each note, how long songs asked for it and how
 * long the singer sang it in tune. Built from the same frames scoring uses, so the profile grows
 * every time someone sings, with no range test. Our own design (docs/suggestions.md).
 *
 * Scoring counts a note an octave away as in tune (`octaveFree`), but the frames keep the real
 * sung pitch, so each note is booked at the octave the singer actually used. A note they never
 * tried stays unknown, never "can't sing".
 *
 * Pitches are whole MIDI notes in A = 440 Hz tuning. Pure TypeScript, no DOM.
 */

import { notePitch, type Melody } from '../singing/melody.ts';
import { centsOff, countedNotes, noteAt, STRICTNESS, type Strictness, type SungFrame } from '../singing/scoring.ts';
import { quantile, type PitchSeconds } from './song-profile.ts';

export const VOICE_VERSION = 1;

export interface SingerVoice {
	version: number;
	/** Seconds songs asked for each note (at the octave the singer chose). */
	asked: PitchSeconds;
	/** Seconds of those sung in tune. */
	hit: PitchSeconds;
	/** When it was last updated, epoch ms. Older evidence fades (VOICE_RULES.halfLifeDays). */
	updatedAt: number;
}

/** Our own first guesses; tune them with real nights. */
export const VOICE_RULES = {
	/** Old singing counts half after this many days, so a voice that improves is noticed. */
	halfLifeDays: 182,
	/** Seconds of evidence a note needs before its own hit rate is trusted over its neighbours. */
	priorSeconds: 2,
	/** How fast trust falls for notes beyond the highest or lowest one heard: rate x this per semitone. */
	beyondEdge: 0.6,
	/** A note counts as within reach when its hit rate is at least this. */
	reachRate: 0.5
};

export function emptyVoice(at = 0): SingerVoice {
	return { version: VOICE_VERSION, asked: {}, hit: {}, updatedAt: at };
}

/** Parses a saved voice; anything malformed gives null. */
export function parseVoice(value: unknown): SingerVoice | null {
	if (typeof value !== 'object' || value === null) return null;
	const v = value as Record<string, unknown>;
	const table = (t: unknown): PitchSeconds | null => {
		if (typeof t !== 'object' || t === null) return null;
		const out: PitchSeconds = {};
		for (const [k, s] of Object.entries(t)) {
			const p = Number(k);
			if (!Number.isInteger(p) || typeof s !== 'number' || !Number.isFinite(s) || s < 0) return null;
			out[p] = s;
		}
		return out;
	};
	const asked = table(v.asked);
	const hit = table(v.hit);
	if (v.version !== VOICE_VERSION || !asked || !hit || typeof v.updatedAt !== 'number') return null;
	return { version: VOICE_VERSION, asked, hit, updatedAt: v.updatedAt };
}

export interface Performance {
	melody: Pick<Melody, 'notes' | 'tuningCents'>;
	/** The singer's frames, as scoring received them. */
	frames: readonly SungFrame[];
	/** Key change applied to the backing (semitones). */
	keyShift: number;
	strictness: Strictness;
	/** Seconds between frames. */
	hop: number;
	/** Song time to count up to: the whole song, or where they stopped. */
	upTo?: number;
	/**
	 * In a duet or group, the stretches of song time this singer sings (parts.ts singingRanges).
	 * Notes outside them are someone else's, so they are not booked as missed.
	 */
	ranges?: readonly (readonly [number, number])[];
	/** When it was sung, epoch ms. */
	at: number;
}

function median(values: number[]): number {
	const s = [...values].sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)];
}

/**
 * Adds one performance to a voice and returns the new voice. Older evidence is faded first.
 * Each note is booked at the octave the singer used for it (the median of their frames); a note
 * they skipped is booked at the octave they used most in the song, as asked and not hit.
 */
export function addPerformance(voice: SingerVoice, perf: Performance, rules = VOICE_RULES): SingerVoice {
	const days = Math.max(0, (perf.at - voice.updatedAt) / 864e5);
	const keep = voice.updatedAt > 0 ? 0.5 ** (days / rules.halfLifeDays) : 1;
	const asked: PitchSeconds = {};
	const hit: PitchSeconds = {};
	for (const [k, s] of Object.entries(voice.asked)) asked[Number(k)] = s * keep;
	for (const [k, s] of Object.entries(voice.hit)) hit[Number(k)] = s * keep;

	const { melody, hop } = perf;
	const notes = melody.notes;
	const upTo = perf.upTo ?? Infinity;
	const tolerance = STRICTNESS[perf.strictness];
	const targets = notes.map((n) => notePitch(melody, n, perf.keyShift));
	const theirs = countedNotes(notes, perf.ranges);

	// Voiced frames grouped by note, with the octave each was sung in.
	const byNote: { midi: number; octave: number }[][] = notes.map(() => []);
	for (const f of perf.frames) {
		if (f.midi === null || !Number.isFinite(f.t) || f.t >= upTo) continue;
		const i = noteAt(notes, f.t);
		if (i < 0) continue;
		byNote[i].push({ midi: f.midi, octave: Math.round((f.midi - targets[i]) / 12) });
	}
	const allOctaves = byNote.flat().map((f) => f.octave);
	const songOctave = allOctaves.length ? median(allOctaves) : 0;

	notes.forEach((n, i) => {
		if (n.end > upTo || !theirs[i]) return;
		const seconds = n.end - n.start;
		if (!(seconds > 0)) return;
		const sung = byNote[i];
		const octave = sung.length ? median(sung.map((f) => f.octave)) : songOctave;
		const target = targets[i] + 12 * octave;
		const frames = Math.max(1, Math.round(seconds / hop));
		const inTune = sung.filter((f) => Math.abs(centsOff(f.midi, target, false)) <= tolerance).length;
		const p = Math.round(target);
		asked[p] = (asked[p] ?? 0) + seconds;
		hit[p] = (hit[p] ?? 0) + (Math.min(frames, inTune) / frames) * seconds;
	});
	return { version: VOICE_VERSION, asked, hit, updatedAt: perf.at };
}

/** Seconds of evidence in total. */
export function voiceSeconds(voice: SingerVoice): number {
	return Object.values(voice.asked).reduce((a, b) => a + b, 0);
}

/**
 * A lookup of the singer's hit rate at any note, 0 to 1, or null with no evidence at all.
 * Each heard note is smoothed toward the singer's overall rate (VOICE_RULES.priorSeconds); notes
 * between heard ones borrow linearly from both sides; notes beyond the edges borrow the edge's
 * rate, lowered by `beyondEdge` per semitone. Our own rules.
 */
export function hitRates(voice: SingerVoice, rules = VOICE_RULES): ((pitch: number) => number) | null {
	const keys = Object.keys(voice.asked)
		.map(Number)
		.filter((k) => voice.asked[k] > 0)
		.sort((a, b) => a - b);
	if (keys.length === 0) return null;
	const totalAsked = keys.reduce((a, k) => a + voice.asked[k], 0);
	const totalHit = keys.reduce((a, k) => a + (voice.hit[k] ?? 0), 0);
	const mean = totalHit / totalAsked;
	const k0 = rules.priorSeconds;
	const rate = new Map(keys.map((k) => [k, ((voice.hit[k] ?? 0) + k0 * mean) / (voice.asked[k] + k0)]));
	const lowest = keys[0];
	const highest = keys[keys.length - 1];
	return (pitch: number) => {
		const p = Math.round(pitch);
		if (p <= lowest) return (rate.get(lowest) as number) * rules.beyondEdge ** (lowest - p);
		if (p >= highest) return (rate.get(highest) as number) * rules.beyondEdge ** (p - highest);
		const exact = rate.get(p);
		if (exact !== undefined) return exact;
		let below = p;
		while (!rate.has(below)) below--;
		let above = p;
		while (!rate.has(above)) above++;
		const w = (p - below) / (above - below);
		return (rate.get(below) as number) * (1 - w) + (rate.get(above) as number) * w;
	};
}

export interface VoiceSummary {
	/** Lowest and highest notes heard with a hit rate of at least VOICE_RULES.reachRate. */
	floor: number;
	ceiling: number;
	/** Where the singer sings in tune most: middle 80% of in-tune seconds. */
	comfort: { low: number; high: number };
	/** Seconds of evidence behind it. */
	seconds: number;
}

/** A summary for showing people ("G2 to D4") and for the fit's high-note load. Null with no evidence. */
export function summarizeVoice(voice: SingerVoice, rules = VOICE_RULES): VoiceSummary | null {
	const rates = hitRates(voice, rules);
	if (!rates) return null;
	const heard = Object.keys(voice.asked)
		.map(Number)
		.filter((k) => voice.asked[k] > 0)
		.sort((a, b) => a - b);
	const reach = heard.filter((k) => rates(k) >= rules.reachRate);
	const low = quantile(voice.hit, 0.1);
	const high = quantile(voice.hit, 0.9);
	return {
		floor: reach.length ? reach[0] : heard[0],
		ceiling: reach.length ? reach[reach.length - 1] : heard[heard.length - 1],
		comfort: { low: low ?? heard[0], high: high ?? heard[heard.length - 1] },
		seconds: voiceSeconds(voice)
	};
}

/**
 * A starting voice from a short range check (sing your lowest to your highest note): every note
 * between counts as two seconds asked and in tune. Replaced by real singing as it comes in.
 */
export function voiceFromRangeCheck(lowest: number, highest: number, at: number): SingerVoice {
	const voice = emptyVoice(at);
	for (let p = Math.round(lowest); p <= Math.round(highest); p++) {
		voice.asked[p] = 2;
		voice.hit[p] = 2;
	}
	return voice;
}
