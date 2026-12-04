/**
 * The built-in test clip the key and tempo check plays through the stretcher. It is made, not
 * shipped: a short song-like stereo mix (a held chord, a bass line, a sung-like tone with vibrato
 * and a kick on every beat), so no recording needs a licence.
 */

export interface TestClip {
	rate: number;
	/** Interleaved stereo samples, -1 to 1. */
	samples: Float32Array;
}

/** The rate songs are downloaded at; the processor converts anything else first. */
export const TEST_CLIP_RATE = 44100;

/** Beats per minute of the clip's kick. */
const BPM = 120;

/** Hz of a MIDI note. */
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** A clip of `seconds`, the same every time (no randomness). */
export function makeTestClip(seconds: number, rate = TEST_CLIP_RATE): TestClip {
	const frames = Math.max(0, Math.round(seconds * rate));
	const samples = new Float32Array(frames * 2);
	const chord = [57, 60, 64].map(hz); // A minor
	const bassNotes = [45, 45, 41, 43].map(hz); // A A F G, one bar each
	const tune = [69, 72, 74, 72, 69, 67, 69, 64].map(hz); // one note a beat
	const beat = 60 / BPM;
	let tunePhase = 0;
	for (let i = 0; i < frames; i++) {
		const t = i / rate;
		const beatIndex = Math.floor(t / beat);
		const inBeat = t - beatIndex * beat;
		let pad = 0;
		for (const f of chord) pad += Math.sin(2 * Math.PI * f * t);
		pad *= 0.06;
		const bass = 0.18 * Math.sin(2 * Math.PI * bassNotes[Math.floor(beatIndex / 4) % bassNotes.length] * t);
		const kick = inBeat < 0.12 ? 0.5 * Math.exp(-inBeat * 30) * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-inBeat * 40)) * inBeat) : 0;
		const vibrato = 1 + 0.01 * Math.sin(2 * Math.PI * 5.5 * t);
		tunePhase += (2 * Math.PI * tune[beatIndex % tune.length] * vibrato) / rate;
		const voice = 0.2 * (Math.sin(tunePhase) + 0.4 * Math.sin(2 * tunePhase) + 0.2 * Math.sin(3 * tunePhase)) * Math.min(1, inBeat * 20);
		samples[i * 2] = clamp(pad + bass + kick + voice * 0.9);
		samples[i * 2 + 1] = clamp(pad + bass + kick + voice * 1.1);
	}
	return { rate, samples };
}

function clamp(x: number): number {
	return Math.max(-1, Math.min(1, x));
}
