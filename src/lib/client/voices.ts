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

/**
 * A voice's gain at audio time `t`, as its fades (stem-player.ts PlainTransport) set it: the
 * setValueCurveAtTime curves are read the way Web Audio reads them, straight lines between their
 * points (https://webaudio.github.io/web-audio-api/#dom-audioparam-setvaluecurveattime).
 */
export function gainAt(voice: Voice, t: number): number {
	const fadedIn = voice.at + voice.fadeIn;
	if (t < voice.at) return voice.fadeIn > 0 ? 0 : 1;
	if (voice.stop !== null && t >= voice.stop) return voice.fadeOut > 0 ? 0 : 1;
	if (voice.stop !== null && voice.fadeOut > 0) {
		const from = voice.stop - voice.fadeOut;
		// A fade out that begins inside the fade in is one straight line down from where the fade in ends.
		if (from < fadedIn) {
			const start = voice.fadeIn > 0 ? fadedIn : voice.at;
			if (t >= start) return 1 - (t - start) / (voice.stop - start);
		} else if (t >= from) return along(curve(false), (t - from) / voice.fadeOut);
	}
	if (t >= fadedIn) return 1;
	const x = (t - voice.at) / voice.fadeIn;
	return voice.smooth ? x : along(curve(true), x);
}

/** A point `x` (0 to 1) of the way along a value curve. */
function along(points: Float32Array, x: number): number {
	const at = Math.max(0, Math.min(1, x)) * (points.length - 1);
	const k = Math.min(points.length - 2, Math.floor(at));
	return points[k] + (points[k + 1] - points[k]) * (at - k);
}
