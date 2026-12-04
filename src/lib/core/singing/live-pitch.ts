/**
 * Live pitch detection for a singer's mic, on the device that holds the mic: a guest's phone
 * (in the browser) or the host laptop. Only the numbers it produces leave the device, never
 * sound (Trevor, 2026-12-03: all audio stays local).
 *
 * The method is YIN (de Cheveigné and Kawahara, "YIN, a fundamental frequency estimator for
 * speech and music", JASA 111(4), 2002): the cumulative mean normalised difference, the first
 * dip under a threshold, and parabolic interpolation. It is our own implementation. The input is
 * first brought down to about 16 kHz, which keeps the work small enough for an older phone:
 * a singing voice's fundamental is well under 1.1 kHz.
 *
 * Pure TypeScript with no DOM, so it runs inside an AudioWorklet, a Worker or a test.
 */

export interface LivePitchOptions {
	/** The mic's sample rate (an AudioContext's sampleRate; usually 48000 on phones). */
	sampleRate: number;
	/** Lowest and highest pitch looked for, in Hz. Defaults cover C2 to C6. */
	fmin?: number;
	fmax?: number;
	/** Seconds between frames. Default 0.01, the same grid as the song's melody. */
	hop?: number;
	/** YIN threshold: lower is stricter about calling a frame pitched. Default 0.15. */
	threshold?: number;
	/** Frames quieter than this RMS are silent. Default 0.004 (about -48 dB full scale). */
	silenceRms?: number;
}

export interface LivePitchFrame {
	/** Seconds since the detector started, at the centre of the frame, in the mic's own clock. */
	time: number;
	/** MIDI pitch with cents as the fraction, or null when no pitch was found. */
	midi: number | null;
	/** How sure YIN is, 0 to 1 (one minus the dip's depth). */
	clarity: number;
	/** RMS level of the frame, 0 to 1. */
	level: number;
}

/**
 * Feed it blocks of mic samples of any size (an AudioWorklet gives 128 at a time); it returns
 * a frame every `hop` seconds once it has enough audio.
 */
export class LivePitchDetector {
	readonly rate: number;
	readonly hopSeconds: number;
	private readonly factor: number;
	private readonly win: number;
	private readonly minTau: number;
	private readonly maxTau: number;
	private readonly hop: number;
	private readonly threshold: number;
	private readonly silenceRms: number;
	/** Downsampled history, newest at the end. */
	private readonly buf: Float32Array;
	private readonly tail: Float32Array;
	private filled = 0;
	private sinceHop = 0;
	/** Downsampled samples received in total. */
	private count = 0;
	private acc = 0;
	private accN = 0;
	private readonly diff: Float64Array;

	constructor(options: LivePitchOptions) {
		const fmin = options.fmin ?? 65.4;
		const fmax = options.fmax ?? 1046.5;
		this.factor = Math.max(1, Math.round(options.sampleRate / 16000));
		this.rate = options.sampleRate / this.factor;
		this.hopSeconds = options.hop ?? 0.01;
		this.hop = Math.max(1, Math.round(this.hopSeconds * this.rate));
		this.maxTau = Math.ceil(this.rate / fmin);
		this.minTau = Math.max(2, Math.floor(this.rate / fmax));
		this.win = this.maxTau + 2;
		this.threshold = options.threshold ?? 0.15;
		this.silenceRms = options.silenceRms ?? 0.004;
		this.buf = new Float32Array(this.win + this.maxTau + 1);
		this.tail = new Float32Array(this.hop);
		this.diff = new Float64Array(this.maxTau + 2);
	}

	/** Frame length in seconds: how much audio one pitch reading looks at. */
	get frameSeconds(): number {
		return this.buf.length / this.rate;
	}

	push(samples: ArrayLike<number>): LivePitchFrame[] {
		const out: LivePitchFrame[] = [];
		for (let i = 0; i < samples.length; i++) {
			// Average groups of `factor` samples: a cheap low-pass before dropping samples.
			this.acc += samples[i];
			this.accN++;
			if (this.accN < this.factor) continue;
			const s = this.acc / this.accN;
			this.acc = 0;
			this.accN = 0;
			this.count++;
			if (this.filled < this.buf.length) {
				this.buf[this.filled++] = s;
				if (this.filled === this.buf.length) out.push(this.analyse());
				continue;
			}
			// Full: collect a hop of new samples, then slide the window once.
			this.tail[this.sinceHop++] = s;
			if (this.sinceHop === this.hop) {
				this.buf.copyWithin(0, this.hop);
				this.buf.set(this.tail, this.buf.length - this.hop);
				this.sinceHop = 0;
				out.push(this.analyse());
			}
		}
		return out;
	}

	private analyse(): LivePitchFrame {
		const x = this.buf;
		const n = x.length;
		const time = (this.count - n / 2) / this.rate;
		let energy = 0;
		for (let i = 0; i < n; i++) energy += x[i] * x[i];
		const level = Math.sqrt(energy / n);
		if (level < this.silenceRms) return { time, midi: null, clarity: 0, level };

		const w = this.win;
		const d = this.diff;
		d[0] = 1;
		let running = 0;
		let found = -1;
		for (let tau = 1; tau <= this.maxTau; tau++) {
			let sum = 0;
			for (let j = 0; j < w && j + tau < n; j++) {
				const delta = x[j] - x[j + tau];
				sum += delta * delta;
			}
			running += sum;
			d[tau] = running > 0 ? (sum * tau) / running : 1;
			// First dip under the threshold, taken at its local minimum.
			if (found < 0 && tau >= this.minTau + 1 && d[tau - 1] < this.threshold && d[tau] >= d[tau - 1]) {
				found = tau - 1;
				break;
			}
		}
		if (found < 0) {
			// No clear dip: report the deepest one but call the frame unpitched.
			let best = this.minTau;
			for (let tau = this.minTau; tau <= this.maxTau; tau++) if (d[tau] < d[best]) best = tau;
			return { time, midi: null, clarity: Math.max(0, 1 - d[best]), level };
		}
		const a = d[found - 1];
		const b = d[found];
		const c = d[found + 1] ?? b;
		const den = a - 2 * b + c;
		const tau = Math.abs(den) > 1e-12 ? found + (0.5 * (a - c)) / den : found;
		const hz = this.rate / tau;
		return { time, midi: 69 + 12 * Math.log2(hz / 440), clarity: Math.max(0, Math.min(1, 1 - b)), level };
	}
}
