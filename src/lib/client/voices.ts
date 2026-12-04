/**
 * The kept pieces of a song with skipped intros and breaks (trim.ts PlayPlan), laid out on the
 * audio clock. Shared by the plain and the Signalsmith transports.
 */
import type { PlayPlan } from '#lib/core/ports.ts';

/**
 * One kept piece of the song: its sources start at `at` on the audio clock, `offset` seconds
 * into the song, and stop at `stop` (null: play to the end). `fadeIn` seconds fade in from
 * `at`; `fadeOut` seconds fade out up to `stop`.
 */
export interface Voice {
	at: number;
	offset: number;
	stop: number | null;
	fadeIn: number;
	fadeOut: number;
	/** A plain linear fade in, for taking over from the same audio. */
	smooth?: boolean;
}

/** Seconds an old voice takes to fade when playback is started again (no click on a resync). */
export const RESTART_FADE = 0.03;

/**
 * The pieces to start at audio time `when`, `song` seconds into the original song. Each next
 * piece starts one crossfade before the last one stops, so their middles meet at the joint where
 * trim.ts songTimeAt jumps. At a tempo (`rate` song seconds per second, key-tempo.ts) every length
 * on the audio clock is divided by the rate. Pure, so it is tested without Web Audio.
 */
export function voicesFor(plan: PlayPlan | undefined, when: number, song: number, rate = 1): Voice[] {
	if (!plan || plan.segments.length === 0) return [{ at: when, offset: song, stop: null, fadeIn: 0, fadeOut: 0 }];
	const { segments } = plan;
	const fade = plan.fade / rate;
	const fadeOut = (plan.fadeOut ?? 0) / rate;
	const half = plan.fade / 2;
	const last = segments.length - 1;
	const first = segments.findIndex((s, k) => song < s.to - (k === last ? 0 : half));
	if (first === -1) return [];
	const voices: Voice[] = [];
	let at = when;
	for (let k = first; k <= last; k++) {
		const s = segments[k];
		// Starting inside a skipped part moves on to where the next piece is heard on its own.
		const offset = k === first ? Math.max(song, s.from + (k === 0 ? 0 : half)) : s.from;
		const stop = at + (s.to - offset) / rate;
		voices.push({ at, offset, stop, fadeIn: k === first ? 0 : fade, fadeOut: k === last ? fadeOut : fade });
		at = stop - fade;
	}
	return voices;
}

/** Equal-power fade curves, so a crossfade keeps the same loudness through the joint. */
export function curve(up: boolean): Float32Array {
	const points = new Float32Array(32);
	for (let i = 0; i < points.length; i++) {
		const x = i / (points.length - 1);
		points[i] = up ? Math.sin((x * Math.PI) / 2) : Math.cos((x * Math.PI) / 2);
	}
	return points;
}
