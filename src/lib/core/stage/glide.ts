// How the Soundstage's lyric lines move up when the singer reaches the next line: "Even glide",
// picked by Trevor on 2026-12-13 from the live previews at
// https://claude.ai/artifact/3J9uTVNk3KQcdSLRJaKRao. Every line moves together on one curve that
// starts and ends gently, and the line leaving and the line coming in move the same step as the
// others, so the column moves as one (LyricsView.svelte).
import { cubicBezier } from './glow.ts';

/** How long the lines take to move, in milliseconds. */
export const GLIDE_MS = 600;
/** The curve: CSS `cubic-bezier(0.4, 0, 0.2, 1)`, a gentle start and a gentle end. */
export const GLIDE_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';

/** The same curve as a function of time from 0 to 1, for transitions written as keyframes. */
export function glideEase(x: number): number {
	return cubicBezier(0.4, 0, 0.2, 1, x);
}

/**
 * How far the line leaving rises and the line coming in rises into place, in pixels: as far as
 * the lines that stay move (the furthest of `moves`), so every line moves the same step. With no
 * line that stays (the first line, or after the break line), `fallback`.
 */
export function glideStep(moves: readonly number[], fallback: number): number {
	const step = Math.max(0, ...moves.map(Math.abs));
	return step >= 1 ? step : fallback;
}
