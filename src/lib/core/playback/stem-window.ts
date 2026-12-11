/**
 * The part of a song a device keeps decoded, and how it is played: the sound work of the song
 * engine (client/song-engine.worklet.ts), kept here so tests run it without a browser.
 *
 * Every stem is decoded a few seconds at a time (`Chunk`) around where the song is, and played by
 * one AudioWorklet on the audio clock: the same voices (voices.ts) as the plain player, so skipped
 * intros and breaks, crossfades and restarts sound the same. A sample that is not decoded yet
 * plays as silence, and timing never moves: the song stays on the room's clock. (Thread "Fix slow,
 * choppy playback on phone", 2026-12-11: decoded whole, one 4:24 song took about 1.6 GB.)
 */
import { gainAt, type Voice } from './voices.ts';

/**
 * A few seconds of one stem, from song sample `start` (at the context's rate), held as 16-bit
 * samples: half the memory of 32-bit floats. A sample is `SAMPLE_SCALE` times the decoded value,
 * so a decoded value up to 2.0 fits (Opus can decode a little past 1.0) and the quietest step is
 * about 90 dB below full scale (about 6 dB a bit, 15 bits), well under what a 160 kbps stem
 * carries. A mono stem's `right` is its `left`. Our own choice, thread "Fix slow, choppy playback
 * on phone", 2026-12-11.
 */
export interface Chunk {
	start: number;
	left: Int16Array;
	right: Int16Array;
}

/** Decoded value 1.0 as a held sample. */
export const SAMPLE_SCALE = 16384;
const UNSCALE = 1 / SAMPLE_SCALE;

/** A chunk from decoded samples (the same array twice for a mono stem). Pure, for tests. */
export function toChunk(start: number, left: Float32Array, right: Float32Array): Chunk {
	const pack = (from: Float32Array) => {
		const out = new Int16Array(from.length);
		for (let i = 0; i < from.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(from[i] * SAMPLE_SCALE)));
		return out;
	};
	const l = pack(left);
	return { start, left: l, right: right === left ? l : pack(right) };
}

/**
 * A voice on the audio clock in frames: `voices.ts` Voice with `at`, `stop`, `fadeIn` and `fadeOut`
 * in context frames and `offset` in song samples. `release` fades it out from that frame over
 * `releaseFrames`, the way a restart lets the old sources go.
 */
export interface FrameVoice extends Voice {
	release?: number;
	releaseFrames?: number;
}

/** A voice from seconds (voices.ts) to frames at `rate`. */
export function toFrames(voice: Voice, rate: number): FrameVoice {
	const frames = (s: number) => Math.round(s * rate);
	return {
		at: frames(voice.at),
		offset: frames(voice.offset),
		stop: voice.stop === null ? null : frames(voice.stop),
		fadeIn: frames(voice.fadeIn),
		fadeOut: frames(voice.fadeOut),
		...(voice.smooth ? { smooth: true } : {})
	};
}

/** A voice's gain at frame `f`: its own fades, then its release. */
export function voiceGain(voice: FrameVoice, f: number): number {
	const own = gainAt(voice, f);
	if (voice.release === undefined || f < voice.release) return own;
	const frames = voice.releaseFrames ?? 0;
	if (frames <= 0 || f >= voice.release + frames) return 0;
	return own * (1 - (f - voice.release) / frames);
}

/** Whether a voice is heard at no frame from `f` on. */
export function voiceDone(voice: FrameVoice, f: number): boolean {
	if (voice.stop !== null && f >= voice.stop) return true;
	return voice.release !== undefined && f >= voice.release + (voice.releaseFrames ?? 0);
}

export class StemWindow {
	/** Each stem's chunks, in song order, not overlapping. */
	readonly #chunks = new Map<string, Chunk[]>();
	readonly #gain = new Float32Array(128);

	/** Adds a chunk; one that overlaps a chunk already held replaces it. */
	add(stem: string, chunk: Chunk): void {
		const list = this.#chunks.get(stem) ?? [];
		const end = chunk.start + chunk.left.length;
		const kept = list.filter((c) => c.start + c.left.length <= chunk.start || c.start >= end);
		kept.push(chunk);
		kept.sort((a, b) => a.start - b.start);
		this.#chunks.set(stem, kept);
	}

	/** Lets go of every chunk that holds nothing inside these song sample ranges. */
	keep(ranges: readonly (readonly [number, number])[]): void {
		for (const [stem, list] of this.#chunks)
			this.#chunks.set(
				stem,
				list.filter((c) => ranges.some(([from, to]) => c.start < to && c.start + c.left.length > from))
			);
	}

	/** Song samples held for a stem, as [start, end) ranges, joined where chunks touch. */
	held(stem: string): [number, number][] {
		const out: [number, number][] = [];
		for (const c of this.#chunks.get(stem) ?? []) {
			const last = out.at(-1);
			const end = c.start + c.left.length;
			if (last && last[1] === c.start) last[1] = end;
			else out.push([c.start, end]);
		}
		return out;
	}

	/** Samples of every stem held, for a memory check. */
	get samples(): number {
		let sum = 0;
		for (const list of this.#chunks.values()) for (const c of list) sum += c.left.length;
		return sum;
	}

	/**
	 * Adds the voices' sound for `frames` frames from context frame `from` into each stem's two
	 * channels (`outputs`, zeroed by the caller).
	 */
	render(from: number, frames: number, voices: readonly FrameVoice[], outputs: ReadonlyMap<string, readonly [Float32Array, Float32Array]>): void {
		const gain = frames <= this.#gain.length ? this.#gain.subarray(0, frames) : new Float32Array(frames);
		for (const voice of voices) {
			if (voiceDone(voice, from)) continue;
			if (from + frames <= voice.at) continue;
			let silent = true;
			for (let i = 0; i < frames; i++) {
				const f = from + i;
				const heard = f >= voice.at && (voice.stop === null || f < voice.stop);
				gain[i] = heard ? voiceGain(voice, f) : 0;
				if (gain[i] !== 0) silent = false;
			}
			if (silent) continue;
			for (const [stem, [left, right]] of outputs) this.#mix(stem, voice.offset + (from - voice.at), frames, gain, left, right);
		}
	}

	/**
	 * Copies `count` samples of a stem from song sample `start` into the channels (the stretcher's
	 * input); what is not held, or before the song, is silence.
	 */
	copy(stem: string, start: number, count: number, left: Float32Array, right: Float32Array): void {
		left.fill(0, 0, count);
		right.fill(0, 0, count);
		const list = this.#chunks.get(stem);
		if (!list) return;
		for (const chunk of list) {
			const end = chunk.start + chunk.left.length;
			if (end <= start || chunk.start >= start + count) continue;
			const from = Math.max(start, chunk.start);
			const to = Math.min(start + count, end);
			for (let s = from; s < to; s++) {
				left[s - start] = chunk.left[s - chunk.start] * UNSCALE;
				right[s - start] = chunk.right[s - chunk.start] * UNSCALE;
			}
		}
	}

	/** Adds `count` samples of a stem from song sample `start`, times `gain`, into the channels. */
	#mix(stem: string, start: number, count: number, gain: Float32Array, left: Float32Array, right: Float32Array): void {
		const list = this.#chunks.get(stem);
		if (!list) return;
		let i = 0;
		while (i < count) {
			const sample = start + i;
			const chunk = find(list, sample);
			if (!chunk) {
				// Not decoded: silence up to the next chunk.
				const next = list.find((c) => c.start > sample);
				i = next ? Math.min(count, next.start - start) : count;
				continue;
			}
			const at = sample - chunk.start;
			const run = Math.min(count - i, chunk.left.length - at);
			for (let k = 0; k < run; k++) {
				const g = gain[i + k] * UNSCALE;
				left[i + k] += chunk.left[at + k] * g;
				right[i + k] += chunk.right[at + k] * g;
			}
			i += run;
		}
	}
}

/** The chunk holding song sample `sample`, or undefined. */
function find(list: readonly Chunk[], sample: number): Chunk | undefined {
	let low = 0;
	let high = list.length - 1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		const c = list[mid];
		if (sample < c.start) high = mid - 1;
		else if (sample >= c.start + c.left.length) low = mid + 1;
		else return c;
	}
	return undefined;
}
