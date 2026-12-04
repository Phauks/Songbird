/**
 * The optional range check on a guest's phone (approved Range check mockup, 2026-12-03): sing
 * "ah" down to your lowest comfortable note, then up to your highest. A note counts once it is
 * held steady for two seconds, so a crack or a slide past a note does not.
 *
 * Fed with the pitch frames the phone already makes for scoring (live-pitch.ts). Only the two
 * notes found are sent to the room. The thresholds are our own guesses. Pure TypeScript.
 */

export const RANGE_RULES = {
	/** Seconds a note must be held to count. */
	holdSeconds: 2,
	/** How far (semitones) the pitch may wander from the held note and still be the same note. */
	wobble: 0.6,
	/** A silence longer than this (seconds) ends the note. */
	gap: 0.2,
	/** Notes outside this (MIDI E1 to C7) are taken as noise, not singing. */
	lowest: 28,
	highest: 96
};

export interface RangeFrame {
	/** Seconds, any clock that only moves forward. */
	time: number;
	midi: number | null;
}

export class RangeCheck {
	/** Every note held long enough, as whole MIDI notes. */
	readonly held = new Set<number>();
	private runStart = 0;
	private runLast = 0;
	private runSum = 0;
	private runCount = 0;
	private runCenter: number | null = null;

	constructor(private readonly rules = RANGE_RULES) {}

	push(frames: readonly RangeFrame[]): void {
		for (const f of frames) {
			const voiced = f.midi !== null && f.midi >= this.rules.lowest && f.midi <= this.rules.highest;
			if (this.runCenter !== null && f.time - this.runLast > this.rules.gap) this.endRun();
			if (!voiced) continue;
			const midi = f.midi as number;
			if (this.runCenter === null || Math.abs(midi - this.runCenter) > this.rules.wobble) {
				this.endRun();
				this.runStart = f.time;
				this.runSum = 0;
				this.runCount = 0;
			}
			this.runSum += midi;
			this.runCount++;
			this.runCenter = this.runSum / this.runCount;
			this.runLast = f.time;
			if (this.runLast - this.runStart >= this.rules.holdSeconds) this.held.add(Math.round(this.runCenter));
		}
	}

	private endRun(): void {
		this.runCenter = null;
		this.runCount = 0;
		this.runSum = 0;
	}

	/** The note being sung now (whole MIDI), or null in silence. */
	get current(): number | null {
		return this.runCenter === null ? null : Math.round(this.runCenter);
	}

	/** How far through the hold the current note is, 0 to 1. */
	get progress(): number {
		if (this.runCenter === null) return 0;
		return Math.min(1, (this.runLast - this.runStart) / this.rules.holdSeconds);
	}

	get lowest(): number | null {
		return this.held.size ? Math.min(...this.held) : null;
	}

	get highest(): number | null {
		return this.held.size ? Math.max(...this.held) : null;
	}
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Scientific pitch name of a whole MIDI note: 60 is C4, 69 is A4. */
export function noteName(midi: number): string {
	const m = Math.round(midi);
	return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}
