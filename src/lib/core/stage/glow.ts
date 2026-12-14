/**
 * The album glow look (approved Stage look mockups, 2026-12-03): three soft coloured blobs that
 * drift slowly behind everything. Where each blob is at a moment, so the glow can be drawn small
 * on one canvas and stretched to the stage, the same as the CSS blobs it stands in for
 * (StageBackground.svelte). Pure TypeScript.
 *
 * Why a canvas: as three CSS elements blurred by 140 px and moved by a CSS animation, each blob was
 * its own layer about 1.7 times the stage's size, so the screen blended about six stage-sized
 * layers every frame. In our headless Chromium test (thread "Smooth the notes lane and lyrics",
 * 2026-12-12) that left 36% of frames undrawn and the notes lane moving in jumps; with the blobs
 * hidden, none were. Holding them still was worse, since the blur was then painted again under
 * every change to the lane and lyrics. Drawn on one small canvas, the glow is one layer.
 */

export interface GlowBlob {
	/** Which of the song's two colours. */
	color: 0 | 1;
	/** Box as a share of the stage, before it drifts. */
	left: number;
	top: number;
	width: number;
	height: number;
	opacity: number;
	/** One drift, there or back, in seconds. */
	seconds: number;
	/** Starts from the far end of its drift (CSS `alternate-reverse`). */
	reverse: boolean;
}

/** The blobs, as the CSS had them: `.a`, `.b` (right -5%) and `.c` (bottom -34%). */
export const GLOW_BLOBS: readonly GlowBlob[] = [
	{ color: 0, left: -0.08, top: -0.18, width: 0.52, height: 0.92, opacity: 0.42, seconds: 38, reverse: false },
	{ color: 1, left: 1 + 0.05 - 0.56, top: 0.24, width: 0.56, height: 0.84, opacity: 0.5, seconds: 47, reverse: true },
	{ color: 0, left: 0.26, top: 1 + 0.34 - 0.58, width: 0.44, height: 0.58, opacity: 0.18, seconds: 55, reverse: false }
];

/** Blur of each blob, in stage pixels (CSS `blur(140px)`). */
export const GLOW_BLUR = 140;
/** A drift's far end: moved by this share of the blob's own size, and grown by `GLOW_GROW` (CSS `translate(6%, 8%) scale(1.15)`). */
export const GLOW_MOVE = { x: 0.06, y: 0.08 };
export const GLOW_GROW = 0.15;

/** A blob as drawn: its middle and half sizes as shares of the stage, its blur in stage pixels. */
export interface PlacedBlob {
	color: 0 | 1;
	x: number;
	y: number;
	rx: number;
	ry: number;
	opacity: number;
	blur: number;
}

/**
 * CSS `cubic-bezier(x1, y1, x2, y2)` at `x` from 0 to 1, found by bisection (CSS Easing Functions
 * Level 1, https://www.w3.org/TR/css-easing-1/#cubic-bezier-easing-functions).
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
	if (x <= 0) return 0;
	if (x >= 1) return 1;
	const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
	let lo = 0;
	let hi = 1;
	for (let i = 0; i < 30; i++) {
		const mid = (lo + hi) / 2;
		if (at(x1, x2, mid) < x) lo = mid;
		else hi = mid;
	}
	return at(y1, y2, (lo + hi) / 2);
}

/** CSS `ease-in-out`. */
export function easeInOut(x: number): number {
	return cubicBezier(0.42, 0, 0.58, 1, x);
}

/** How far along its drift a blob is, 0 to 1, `seconds` after the look started (CSS `alternate`, `ease-in-out`). */
export function driftAt(blob: Pick<GlowBlob, 'seconds' | 'reverse'>, seconds: number): number {
	const s = Math.max(0, seconds);
	const round = Math.floor(s / blob.seconds);
	const part = (s - round * blob.seconds) / blob.seconds;
	const back = (round % 2 === 1) !== blob.reverse;
	return easeInOut(back ? 1 - part : part);
}

/** Every blob, `seconds` after the look started; `still` holds them as they were with no animation. */
export function glowAt(seconds: number, still = false): PlacedBlob[] {
	return GLOW_BLOBS.map((blob) => {
		const p = still ? 0 : driftAt(blob, seconds);
		const grow = 1 + GLOW_GROW * p;
		return {
			color: blob.color,
			x: blob.left + blob.width / 2 + GLOW_MOVE.x * blob.width * p,
			y: blob.top + blob.height / 2 + GLOW_MOVE.y * blob.height * p,
			rx: (blob.width / 2) * grow,
			ry: (blob.height / 2) * grow,
			opacity: blob.opacity,
			blur: GLOW_BLUR * grow
		};
	});
}

/**
 * How often the glow is drawn again, in ms. A blob's edge moves at most about 4 stage pixels a
 * second (blob b: 54 px across and 67 px wider over 47 s, at most 1.5 times the average speed), so
 * four times a second moves it about a pixel each time, under 140 px of blur. Each redraw sends the
 * whole canvas to the screen again: at ten times a second (100 ms) and a quarter of the stage's
 * size, that took 17% of a 4x slowed processor's main thread, and at this rate and an eighth, 5%
 * (thread "Cut Soundstage CPU use per frame", 2026-12-14). Our own choice and measurement.
 */
export const GLOW_REDRAW_MS = 250;
/**
 * The glow canvas is this many times smaller than the stage in each direction; under 140 px of blur
 * nothing finer shows: the still look matched the quarter-size canvas within 3 of 255 colour levels
 * in our screenshot (2026-12-14). Our own choice.
 */
export const GLOW_SHRINK = 8;
