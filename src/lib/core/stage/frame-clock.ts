/**
 * The clock the Soundstage draws moving things by (the notes lane, the lyric wipe), one reading a
 * frame. Pure TypeScript.
 *
 * Reading `Date.now()` inside the frame callback gives the time the callback happened to run, which
 * wanders within the frame by as much as the main thread is busy: in our headless Chromium test of
 * the Soundstage (thread "Smooth the notes lane and lyrics", 2026-12-12) callbacks ran a median of
 * 9 ms and up to 16 ms after their frame began, so the lane moved by uneven steps, up to about one
 * frame's worth of travel (5 px) off. The frame's own timestamp, the time its rendering began (HTML
 * standard, "run the animation frame callbacks":
 * https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html#run-the-animation-frame-callbacks),
 * moves by whole frames, so each frame is drawn for a time one frame after the last.
 *
 * Each frame is drawn for when it reaches the screen, one refresh after its frame began, rather
 * than when its work started (our own choice: the earliest a frame can show is the next refresh).
 */

/** Frames whose spacing gives the display's refresh interval: the shortest gap among the latest ones. */
export const REFRESH_FRAMES = 60;
/** Gaps outside this range in ms are not a refresh interval (a throttled tab, a stall). */
export const REFRESH_RANGE = { min: 4, max: 50 };
/**
 * A gap between the wall clock and the frame clock that moves more than this many ms at once is
 * the wall clock being set: it is taken at once. Smaller moves are eased in (`CLOCK_EASE`), since a
 * `Date.now()` reading is only whole milliseconds.
 */
export const CLOCK_JUMP_MS = 50;
/** Share of each new reading of the gap taken in, a frame. Our own choice: about a second at 60 frames a second. */
export const CLOCK_EASE = 0.02;

/** The display's refresh interval, measured from frame timestamps: the shortest gap among the latest `REFRESH_FRAMES`. */
export class RefreshMeter {
	#last: number | null = null;
	#gaps: number[] = [];
	#refresh = 1000 / 60;

	/** Takes in the frame that began at `frameTime` (ms) and returns the gap since the last one (0 for the first). */
	frame(frameTime: number): number {
		const step = this.#last === null ? 0 : frameTime - this.#last;
		if (this.#last !== null && step >= REFRESH_RANGE.min && step <= REFRESH_RANGE.max) {
			this.#gaps.push(step);
			if (this.#gaps.length > REFRESH_FRAMES) this.#gaps.shift();
			this.#refresh = Math.min(...this.#gaps);
		}
		this.#last = frameTime;
		return step;
	}

	/** The refresh interval in ms, as measured so far (60 Hz until measured). */
	get refresh(): number {
		return this.#refresh;
	}
}

export class FrameClock {
	/** `Date.now()` minus `performance.now()`, eased. */
	#gap: number | null = null;
	#meter = new RefreshMeter();

	/**
	 * The wall-clock time (as `Date.now()`, ms) at which the frame that began at `frameTime` (the
	 * animation frame timestamp, on the `performance.now()` clock) reaches the screen. `perfNow` and
	 * `dateNow` are read together, now.
	 */
	frame(frameTime: number, perfNow: number, dateNow: number): number {
		const reading = dateNow - perfNow;
		this.#gap = this.#gap === null || Math.abs(reading - this.#gap) > CLOCK_JUMP_MS ? reading : this.#gap + (reading - this.#gap) * CLOCK_EASE;
		this.#meter.frame(frameTime);
		return frameTime + this.#gap + this.#meter.refresh;
	}

	/** The display's refresh interval in ms, as measured so far. */
	get refresh(): number {
		return this.#meter.refresh;
	}
}

/** Seconds a second the drawn speaker delay may move by: 2%, too little to see in the lane's speed. Our own choice. */
export const DELAY_SLEW = 0.02;
/** A change in the speaker delay bigger than this, in seconds, is a real move (the sound was moved too): taken at once. */
export const DELAY_JUMP = 0.05;

/**
 * The speaker delay the lane and lyrics are drawn with (stem-player.ts `heardDelay`), moved toward
 * each new reading by at most `DELAY_SLEW` of the time passed, so a reading that wobbles never
 * makes the lane speed up and slow down. A change bigger than `DELAY_JUMP` is taken at once.
 */
export function steadyDelay(shown: number | null, reading: number, seconds: number): number {
	if (shown === null || Math.abs(reading - shown) > DELAY_JUMP) return reading;
	const most = DELAY_SLEW * Math.max(0, seconds);
	return shown + Math.max(-most, Math.min(most, reading - shown));
}
