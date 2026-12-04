/**
 * The built-in test clip device checks time prep steps on. It is made, not shipped: a short
 * song-like stereo mix (a held chord, a bass line, a sung-like tone with vibrato and a kick on
 * every beat), so every step has something to work on and no recording needs a licence. The
 * steps' speed depends on the clip's length and sample rate, not on what it sounds like (our own
 * reasoning: HT-Demucs and the other models run the same amount of work per second of audio).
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

/** A 16-bit stereo WAV file of the clip. */
export function encodeWav(clip: TestClip): Uint8Array {
	const channels = 2;
	const dataBytes = clip.samples.length * 2;
	const bytes = new Uint8Array(44 + dataBytes);
	const view = new DataView(bytes.buffer);
	const text = (at: number, s: string) => [...s].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + dataBytes, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, channels, true);
	view.setUint32(24, clip.rate, true);
	view.setUint32(28, clip.rate * channels * 2, true);
	view.setUint16(32, channels * 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, dataBytes, true);
	for (let i = 0; i < clip.samples.length; i++) view.setInt16(44 + i * 2, Math.round(clip.samples[i] * 32767), true);
	return bytes;
}

/** The clip lengths a quick check times, in seconds (about one and two HT-Demucs segments). */
export const QUICK_CLIPS: readonly [number, number] = [8, 16];

/**
 * Splits two timed runs into start-up and work: the work grows with the clip, the start-up does
 * not, so the line through both points gives each (our own method). Measurement noise can make
 * the short run look slower than its share; start-up is never below zero.
 */
export function fitTiming(short: { clipSeconds: number; totalSeconds: number }, long: { clipSeconds: number; totalSeconds: number }): { clipSeconds: number; workSeconds: number; startSeconds: number } {
	const span = long.clipSeconds - short.clipSeconds;
	if (span <= 0) throw new Error('the second clip must be longer');
	const perSecond = Math.max(0, (long.totalSeconds - short.totalSeconds) / span);
	const startSeconds = Math.max(0, short.totalSeconds - perSecond * short.clipSeconds);
	return { clipSeconds: long.clipSeconds, workSeconds: Math.max(0, long.totalSeconds - startSeconds), startSeconds };
}
