/**
 * Automatic mute (a noise gate) and Softer S sounds (a de-esser) for one mic. Plain sample loops,
 * so the mic engine runs them in an AudioWorklet (src/lib/client/mic-dynamics.worklet.ts) and
 * tests run them here. Both can be switched off per mic (Trevor, 2026-12-03: every audio step can
 * be switched off); off, they pass the sound through untouched.
 *
 * Approved in the "New sound controls" mockups (Trevor, 2026-12-05,
 * https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro#page-soundcontrols). Research and sources:
 * https://claude.ai/artifact/485rFYAS3TauaJ9k9sKkb4.
 */

const dbToLin = (db: number) => 10 ** (db / 20);
/** One-pole smoothing coefficient for a time constant in ms. */
const coefficient = (ms: number, sampleRate: number) => Math.exp(-1 / ((ms / 1000) * sampleRate));

/**
 * Gate settings. A gate opens above a threshold and closes a few dB below it (two thresholds stop
 * it flickering), stays open for a hold time, then fades (https://en.wikipedia.org/wiki/Noise_gate).
 * The numbers are our own picks for a sung voice: it opens well under quiet singing and closes to
 * -40 dB rather than silence, so a missed word stays faintly heard.
 */
export const GATE = { openDb: -45, closeDb: -51, holdMs: 250, attackMs: 1, releaseMs: 150, floorDb: -40, envelopeMs: 20 } as const;

export class Gate {
	on = false;
	#open = false;
	#hold = 0;
	#gain = 1;
	#env = 0;
	readonly #holdSamples: number;
	readonly #attack: number;
	readonly #release: number;
	readonly #decay: number;
	readonly #openLin = dbToLin(GATE.openDb);
	readonly #closeLin = dbToLin(GATE.closeDb);
	readonly #floor = dbToLin(GATE.floorDb);

	constructor(sampleRate: number) {
		this.#holdSamples = Math.round((GATE.holdMs / 1000) * sampleRate);
		this.#attack = coefficient(GATE.attackMs, sampleRate);
		this.#release = coefficient(GATE.releaseMs, sampleRate);
		this.#decay = coefficient(GATE.envelopeMs, sampleRate);
	}

	/** True while the gate lets the sound through. */
	get open(): boolean {
		return this.#open;
	}

	/** Gates `samples` in place. */
	process(samples: Float32Array): void {
		if (!this.on) {
			// Off: pass through, and start open next time it is switched on.
			this.#open = true;
			this.#gain = 1;
			return;
		}
		for (let i = 0; i < samples.length; i++) {
			const x = samples[i];
			const level = Math.abs(x);
			this.#env = level > this.#env ? level : this.#env * this.#decay;
			if (this.#env >= this.#openLin) {
				this.#open = true;
				this.#hold = this.#holdSamples;
			} else if (this.#env < this.#closeLin) {
				if (this.#hold > 0) this.#hold--;
				else this.#open = false;
			}
			const target = this.#open ? 1 : this.#floor;
			const k = target > this.#gain ? this.#attack : this.#release;
			this.#gain = target + (this.#gain - target) * k;
			samples[i] = x * this.#gain;
		}
	}
}

/**
 * De-esser settings. Sibilance sits around 3 to 8 kHz depending on the voice (Apple, Logic Pro:
 * https://support.apple.com/en-in/102006), so the sound is split at `splitHz` and only the part above
 * it is turned down, and only while it outweighs the rest of the voice (an S, not a bright vowel).
 * Thresholds and depth are our own picks.
 */
export const DE_ESS = { splitHz: 4500, thresholdDb: -30, share: 0.5, maxCutDb: -9, attackMs: 1, releaseMs: 60, envelopeMs: 10 } as const;

/** RBJ cookbook low-pass biquad (https://www.w3.org/TR/audio-eq-cookbook/), Q 0.707. */
function lowPass(hz: number, sampleRate: number) {
	const w = (2 * Math.PI * hz) / sampleRate;
	const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
	const cos = Math.cos(w);
	const a0 = 1 + alpha;
	return { b0: (1 - cos) / 2 / a0, b1: (1 - cos) / a0, b2: (1 - cos) / 2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

export class DeEsser {
	on = false;
	readonly #f: ReturnType<typeof lowPass>;
	#x1 = 0;
	#x2 = 0;
	#y1 = 0;
	#y2 = 0;
	#envHigh = 0;
	#envAll = 0;
	#gain = 1;
	readonly #attack: number;
	readonly #release: number;
	readonly #decay: number;
	readonly #threshold = dbToLin(DE_ESS.thresholdDb);
	readonly #floor = dbToLin(DE_ESS.maxCutDb);

	constructor(sampleRate: number) {
		this.#f = lowPass(DE_ESS.splitHz, sampleRate);
		this.#attack = coefficient(DE_ESS.attackMs, sampleRate);
		this.#release = coefficient(DE_ESS.releaseMs, sampleRate);
		this.#decay = coefficient(DE_ESS.envelopeMs, sampleRate);
	}

	/** How far the high part is turned down now, as a gain (1 = not at all). */
	get gain(): number {
		return this.#gain;
	}

	/** Softens S sounds in `samples` in place. */
	process(samples: Float32Array): void {
		const f = this.#f;
		for (let i = 0; i < samples.length; i++) {
			const x = samples[i];
			// The low part, kept running while off so switching on never clicks. The high part is the
			// rest, so the two always add back up to the sound exactly.
			const low = f.b0 * x + f.b1 * this.#x1 + f.b2 * this.#x2 - f.a1 * this.#y1 - f.a2 * this.#y2;
			this.#x2 = this.#x1;
			this.#x1 = x;
			this.#y2 = this.#y1;
			this.#y1 = low;
			const high = x - low;
			if (!this.on) {
				this.#gain = 1;
				continue;
			}
			const h = Math.abs(high);
			const a = Math.abs(x);
			this.#envHigh = h > this.#envHigh ? h : this.#envHigh * this.#decay;
			this.#envAll = a > this.#envAll ? a : this.#envAll * this.#decay;
			const sibilant = this.#envHigh > this.#threshold && this.#envHigh > DE_ESS.share * this.#envAll;
			const target = sibilant ? Math.max(this.#floor, this.#threshold / this.#envHigh) : 1;
			const k = target < this.#gain ? this.#attack : this.#release;
			this.#gain = target + (this.#gain - target) * k;
			// The low part plus the high part turned down.
			samples[i] = low + this.#gain * high;
		}
	}
}

/** Messages the mic engine sends a dynamics worklet: switch its step on or off. */
export interface DynamicsMessage {
	on: boolean;
}

/** Which step a dynamics worklet runs. */
export type DynamicsKind = 'gate' | 'deEss';
