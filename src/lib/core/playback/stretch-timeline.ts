/**
 * The timed changes of a key and tempo stretcher and its gain lines, as the song engine's AudioWorklet
 * (client/song-engine.worklet.ts) plays them. Kept here so tests run them without a browser.
 *
 * A stretcher's changes say where in the song it reads (`input`, song seconds), at what tempo
 * (`rate`) and key (`semitones`), from a time on the audio clock (`output`). This is the time map of
 * signalsmith-stretch 1.3.2's own worklet (`schedule` and `process` in SignalsmithStretch.mjs,
 * https://unpkg.com/signalsmith-stretch@1.3.2/SignalsmithStretch.mjs), with one difference: its
 * worklet kept only one waiting change, so a list of them (the pieces of a song with skipped
 * breaks) had to be sent one at a time from a timer; here the whole list is kept.
 */

/** A change, as the transport sends it; what is left out carries on from the change before. */
export interface StretchChange {
	/** Audio clock seconds the change is heard from; left out, now. */
	output?: number;
	/** Song seconds read at `output`; left out, where the stretcher has got to by then. */
	input?: number;
	rate?: number;
	semitones?: number;
	active?: boolean;
}

export interface StretchSegment {
	output: number;
	input: number;
	rate: number;
	semitones: number;
	active: boolean;
}

export class StretchTimeline {
	#segments: StretchSegment[] = [{ output: 0, input: 0, rate: 1, semitones: 0, active: false }];

	/**
	 * Replaces every change still to come at audio time `now` with these, in time order. The one
	 * playing now carries on until the first of them.
	 */
	set(changes: readonly StretchChange[], now: number): void {
		const playing = this.at(now);
		this.#segments = [playing];
		for (const change of changes) {
			const last = this.#segments[this.#segments.length - 1];
			const output = Math.max(change.output ?? now, last.output);
			const input = change.input ?? last.input + (output - last.output) * (last.active ? last.rate : 0);
			this.#segments.push({
				output,
				input,
				rate: change.rate ?? last.rate,
				semitones: change.semitones ?? last.semitones,
				active: change.active ?? last.active
			});
		}
	}

	/** The segment heard at audio time `t`; the ones before it are let go (time only moves on). */
	at(t: number): StretchSegment {
		while (this.#segments.length > 1 && this.#segments[1].output <= t) this.#segments.shift();
		return this.#segments[0];
	}

	/** Song seconds read at audio time `t`. */
	inputAt(t: number): number {
		const s = this.at(t);
		return s.input + (t - s.output) * (s.active ? s.rate : 0);
	}

	/** The segments still held, for tests. */
	get segments(): readonly StretchSegment[] {
		return this.#segments;
	}
}

interface GainEvent {
	time: number;
	value: number;
	ramp: boolean;
}

/**
 * A gain over time, set the way an AudioParam is (https://webaudio.github.io/web-audio-api/#AudioParam):
 * `setValueAtTime` holds a value from a time, `linearRampToValueAtTime` ramps to a value from the
 * event before it, and `cancelScheduledValues` drops every event from a time on.
 */
export class GainLine {
	#events: GainEvent[] = [];

	constructor(private readonly initial = 1) {}

	setValueAtTime(value: number, time: number): void {
		this.#insert({ time, value, ramp: false });
	}

	linearRampToValueAtTime(value: number, time: number): void {
		this.#insert({ time, value, ramp: true });
	}

	cancelScheduledValues(time: number): void {
		this.#events = this.#events.filter((e) => e.time < time);
	}

	#insert(event: GainEvent): void {
		let i = this.#events.length;
		while (i > 0 && this.#events[i - 1].time > event.time) i--;
		this.#events.splice(i, 0, event);
	}

	/** The gain at time `t`. */
	valueAt(t: number): number {
		const events = this.#events;
		let i = -1;
		while (i + 1 < events.length && events[i + 1].time <= t) i++;
		const before = i >= 0 ? events[i] : null;
		const next = events[i + 1];
		if (next?.ramp && before) {
			const span = next.time - before.time;
			return span <= 0 ? next.value : before.value + ((next.value - before.value) * (t - before.time)) / span;
		}
		return before ? before.value : this.initial;
	}

	/** Lets go of the events no time from `t` on needs. */
	forget(t: number): void {
		let i = 0;
		while (i + 1 < this.#events.length && this.#events[i + 1].time <= t) i++;
		if (i > 0) this.#events = this.#events.slice(i);
	}

	/** Events still held, for tests. */
	get size(): number {
		return this.#events.length;
	}
}

/** One AudioParam call, as it is sent to the worklet. */
export type GainCall = { op: 'set' | 'ramp' | 'cancel'; value: number; time: number };

/** Applies a sent call to a line. */
export function applyGainCall(line: GainLine, call: GainCall): void {
	if (call.op === 'set') line.setValueAtTime(call.value, call.time);
	else if (call.op === 'ramp') line.linearRampToValueAtTime(call.value, call.time);
	else line.cancelScheduledValues(call.time);
}
