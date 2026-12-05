/**
 * Sends a Signalsmith stretcher its timed changes one at a time.
 *
 * signalsmith-stretch 1.3.2 keeps a list of timed changes in its worklet. When a change arrives,
 * its `schedule` drops every change timed at or after the moment the message arrives (or after
 * `outputTime`, when the message has one), and then drops every change timed before the new one
 * (our reading of SignalsmithStretch.mjs, `schedule` in the worklet, and the same code on
 * github.com/Signalsmith-Audio/signalsmith-stretch main, web/web-wrapper.js, 2026-12-05). Either
 * way only one change survives:
 *
 * - With no `outputTime`, a second change sent at once drops the first one, before it is heard.
 * - With `outputTime` set to the change's own time (what this transport did before), the change
 *   drops the one playing now and takes over at once. A song with skipped parts ends its list
 *   with a stop at the song's end, so the stretcher went quiet as soon as the key or tempo moved
 *   (thread "Fix key and tempo changes sounding bad", 2026-12-05, reproduced in Chromium).
 *
 * So the first change goes now with no `outputTime`, which clears what was waiting, and each later
 * one is sent once the one before it is playing: the worklet then keeps the one playing and adds
 * the new one after it. Changes are seconds apart (pieces of a song), and a change needs to arrive
 * only the stretcher's latency (about 120 ms) before its time, so a timer has plenty of room.
 */
import type { StretchChange } from 'signalsmith-stretch';

/** How long after a change's time the next one is sent, so the worklet already plays it. */
export const SETTLE = 0.05;

export interface FeedClock {
	/** The audio clock, in seconds (AudioContext.currentTime). */
	now(): number;
	/** Runs `run` after about `seconds`; returns a way to cancel it. */
	after(seconds: number, run: () => void): () => void;
}

/** The browser's own timers. */
export const browserClock = (context: BaseAudioContext): FeedClock => ({
	now: () => context.currentTime,
	after(seconds, run) {
		const id = setTimeout(run, Math.max(0, seconds) * 1000);
		return () => clearTimeout(id);
	}
});

export class StretchFeed {
	#waiting: StretchChange[] = [];
	#cancel: (() => void) | null = null;
	/** Audio time of the last change sent. */
	#last = 0;

	constructor(
		private readonly send: (change: StretchChange) => void,
		private readonly clock: FeedClock
	) {}

	/** Replaces every waiting change with these, in time order. The first is sent now. */
	set(changes: readonly StretchChange[]): void {
		this.#cancel?.();
		this.#cancel = null;
		this.#waiting = [...changes];
		this.#next();
	}

	/** Changes not sent yet, for tests. */
	get waiting(): readonly StretchChange[] {
		return this.#waiting;
	}

	#next(): void {
		const change = this.#waiting.shift();
		if (!change) return;
		this.send(change);
		this.#last = change.output ?? this.clock.now();
		this.#arm();
	}

	#arm(): void {
		if (this.#waiting.length === 0) return;
		const wait = this.#last + SETTLE - this.clock.now();
		this.#cancel = this.clock.after(wait, () => {
			this.#cancel = null;
			// A timer can fire a moment early; sending before the last change plays would drop it.
			if (this.clock.now() < this.#last + SETTLE) this.#arm();
			else this.#next();
		});
	}
}
