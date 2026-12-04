/**
 * The song-fair score: a score adjusted for how hard the song is, so people who sing different
 * songs can be ranked together (party modes design, "Fairness").
 *
 * Japanese karaoke chains compare singers on the same song; Songbird has no nationwide numbers,
 * so this is our own two-step design, with first-guess numbers to tune from real nights:
 * 1. Until a song has been scored FAIR_HISTORY times on this computer, a difficulty estimate from
 *    its melody (range, notes per second, big jumps) moves the score by at most FAIR_GUESS points.
 * 2. After that, the score is compared with the song's own average from past nights: a 78 on a
 *    song people average 70 on counts for more than an 82 where they average 85.
 * The plain score stays what the score card shows; this one is only for ranking. Pure TypeScript.
 */
import type { Melody } from '../singing/melody.ts';

/** Scores of one song needed before its own average is used. */
export const FAIR_HISTORY = 3;
/** The most the melody estimate moves a score, either way. */
export const FAIR_GUESS = 5;
/** The most the song's own average moves a score, either way. */
export const FAIR_HISTORY_LIMIT = 15;
/** The middle used when there are too few scores of any song to know this room's usual. */
export const FAIR_BASELINE = 80;

export interface FairInput {
	/** The melody estimate from 0 (easy) to 1 (hard), or null without a melody. */
	difficulty: number | null;
	/** This song's scores from earlier nights. */
	past: readonly number[];
	/** The room's usual score over every song, or null when too few are known. */
	baseline: number | null;
}

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * How hard a melody looks to sing, from 0 to 1: the range between its 10th and 90th percentile
 * notes (12 semitones counts as easy, 24 as hard), notes per sung second (1.5 easy, 4 hard) and
 * the share of jumps of 5 semitones or more (0 easy, a quarter hard), weighted 0.4, 0.4 and 0.2.
 * All thresholds are our own guesses. Null for a melody too short to judge.
 */
export function melodyDifficulty(melody: Pick<Melody, 'notes'>): number | null {
	const notes = melody.notes;
	if (notes.length < 8) return null;
	const pitches = notes.map((n) => n.midi).sort((a, b) => a - b);
	const at = (share: number) => pitches[Math.min(pitches.length - 1, Math.floor(share * pitches.length))];
	const range = at(0.9) - at(0.1);
	const sung = notes.reduce((total, n) => total + (n.end - n.start), 0);
	const perSecond = sung > 0 ? notes.length / sung : 0;
	let jumps = 0;
	for (let i = 1; i < notes.length; i++) if (Math.abs(notes[i].midi - notes[i - 1].midi) >= 5) jumps++;
	const jumpShare = jumps / (notes.length - 1);
	const d = 0.4 * clamp((range - 12) / 12, 0, 1) + 0.4 * clamp((perSecond - 1.5) / 2.5, 0, 1) + 0.2 * clamp(jumpShare / 0.25, 0, 1);
	return Math.round(d * 1000) / 1000;
}

/** The song-fair score for a plain score, to one decimal, between 0 and 100. */
export function fairScore(score: number, input: FairInput): number {
	let fair = score;
	if (input.past.length >= FAIR_HISTORY) {
		const shift = (input.baseline ?? FAIR_BASELINE) - mean(input.past);
		fair = score + clamp(shift, -FAIR_HISTORY_LIMIT, FAIR_HISTORY_LIMIT);
	} else if (input.difficulty !== null) {
		fair = score + (clamp(input.difficulty, 0, 1) - 0.5) * 2 * FAIR_GUESS;
	}
	return Math.round(clamp(fair, 0, 100) * 10) / 10;
}

/** The room's usual score: the mean of every known score, once there are at least 5. */
export function baselineOf(scores: readonly number[]): number | null {
	return scores.length >= 5 ? Math.round(mean(scores) * 10) / 10 : null;
}
