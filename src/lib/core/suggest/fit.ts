/**
 * How well a song fits a singer: their predicted pitch score on it, at the best key we can offer.
 *
 * For each note of the song, the singer's hit rate at that pitch, weighted by how long the note
 * lasts. Every allowed key shift is tried, each with the singer an octave down, as written, or
 * an octave up (scoring counts octaves as in tune, so that move is free). Small costs for long
 * held notes above the singer's comfort band and for moving the key keep the choice sensible.
 * The formula and its numbers are our own first guesses (docs/suggestions.md); tune them with
 * real nights, like the scoring weights.
 *
 * Pure TypeScript, no DOM.
 */

import { hitRates, summarizeVoice, VOICE_RULES, type SingerVoice } from './singer-profile.ts';
import type { ProfileSource, SongVocalProfile, VocalLine } from './song-profile.ts';

export const FIT_RULES = {
	/** Largest key change offered, in semitones either way. A setting; the key and tempo work decides the default. */
	maxKeyShift: 4,
	/** Cost per semitone of key change: shifted backing sounds a little less natural. */
	keyCost: 0.01,
	/** Cost for the share of singing that is long notes above the singer's comfort band. */
	loadCost: 0.5,
	/** Fit at or above this reads "fits you"; at or above `stretchAt` reads "stretch". */
	fitsAt: 0.6,
	stretchAt: 0.35
};

export type FitRules = typeof FIT_RULES;

export interface FitResult {
	/** 0 to 1: predicted share of the song sung in tune, less the costs. */
	score: number;
	/** Predicted share in tune before costs. */
	predicted: number;
	/** Key change for the backing, semitones. */
	keyShift: number;
	/** Octave the singer sings in against the shifted song: -1, 0 or 1. Per singer in a duet. */
	octaves: number[];
	/** Where the song's range came from: measured notes or a guess. */
	source: ProfileSource;
	label: 'fits' | 'stretch' | 'out-of-reach';
}

interface LineFit {
	predicted: number;
	load: number;
	octave: number;
}

/** Best octave for one singer on one line at one key shift, or null with no voice evidence. */
function fitLine(rates: (p: number) => number, comfortHigh: number, line: VocalLine, keyShift: number): LineFit | null {
	let best: LineFit | null = null;
	for (const octave of [0, -1, 1]) {
		const shift = keyShift + 12 * octave;
		let hit = 0;
		let above = 0;
		for (const [k, s] of Object.entries(line.pitchTime)) hit += s * rates(Number(k) + shift);
		for (const [k, s] of Object.entries(line.longTime)) if (Number(k) + shift > comfortHigh) above += s;
		const fit = { predicted: hit / line.seconds, load: above / line.seconds, octave };
		// Strictly better only, so ties keep the octave as written.
		if (!best || fit.predicted - fit.load > best.predicted - best.load + 1e-9) best = fit;
	}
	return best;
}

function labelOf(score: number, rules: FitRules): FitResult['label'] {
	return score >= rules.fitsAt ? 'fits' : score >= rules.stretchAt ? 'stretch' : 'out-of-reach';
}

/**
 * Fit for one or two singers. With two, each sings their own duet part (the whole song when the
 * profile has no parts), both at the same key since there is one backing track, and the fit is
 * the weaker of the two. Null when any singer has no evidence yet.
 */
export function fitSong(
	voices: readonly SingerVoice[],
	song: SongVocalProfile,
	rules: FitRules = FIT_RULES,
	voiceRules = VOICE_RULES
): FitResult | null {
	if (voices.length === 0) return null;
	const singers = voices.map((v) => ({ rates: hitRates(v, voiceRules), summary: summarizeVoice(v, voiceRules) }));
	if (singers.some((s) => !s.rates || !s.summary)) return null;
	const lines: VocalLine[] = voices.length === 2 && song.parts ? song.parts : voices.map(() => song);

	let best: FitResult | null = null;
	let bestValue = -Infinity;
	// Smallest moves first, so ties keep the key nearest the original.
	const shifts = [0];
	for (let k = 1; k <= rules.maxKeyShift; k++) shifts.push(-k, k);
	for (const keyShift of shifts) {
		const fits = singers.map((s, i) =>
			fitLine(s.rates as (p: number) => number, (s.summary as NonNullable<typeof s.summary>).comfort.high, lines[i], keyShift)
		);
		const values = fits.map((f) => (f as LineFit).predicted - rules.loadCost * (f as LineFit).load);
		const worst = Math.min(...values);
		const value = worst - rules.keyCost * Math.abs(keyShift);
		if (value > bestValue + 1e-9) {
			bestValue = value;
			const weakest = values.indexOf(worst);
			const score = Math.max(0, Math.min(1, value));
			best = {
				score,
				predicted: (fits[weakest] as LineFit).predicted,
				keyShift,
				octaves: fits.map((f) => (f as LineFit).octave),
				source: song.source,
				label: labelOf(score, rules)
			};
		}
	}
	return best;
}
