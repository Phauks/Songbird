/**
 * The song engine: one AudioWorklet that holds the decoded part of a song and plays it, as it is
 * or through the key and tempo stretchers. One output per stem, two channels each, so the mixer's
 * stem faders stay as they are (stem-player.ts).
 *
 * Every sample of the song is held once, here: chunks arrive transferred, not copied
 * (https://developer.mozilla.org/docs/Web/API/MessagePort/postMessage), and the stretchers read
 * straight from the same window. Before this, the stretcher was signalsmith-stretch's own
 * AudioWorkletNode with its own copy of every stem, and a list of changes had to be fed to it one
 * at a time (thread "Fix slow, choppy playback on phone", 2026-12-11).
 *
 * The stretcher is Signalsmith Stretch (MIT), the WASM build in the signalsmith-stretch 1.3.2
 * package, run the way that package's own worklet runs it (`process` in SignalsmithStretch.mjs):
 * each block it is given the input up to where the song should be heard after its latency,
 * `_seek`, then `_process`. The sound work that needs no WASM (voices, the window, the time map
 * and gains) is in src/lib/core/playback and tested there.
 */
import { StemWindow, voiceDone, type Chunk, type FrameVoice } from '#lib/core/playback/stem-window.ts';
import { applyGainCall, GainLine, StretchTimeline, type GainCall, type StretchChange } from '#lib/core/playback/stretch-timeline.ts';
import { SignalsmithModule, type StretchWasm } from 'signalsmith-stretch';

// The AudioWorklet global scope (https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletGlobalScope).
declare const currentFrame: number;
declare const currentTime: number;
declare const sampleRate: number;
declare class AudioWorkletProcessor {
	readonly port: MessagePort;
	constructor(options?: { processorOptions?: unknown });
}
declare function registerProcessor(name: string, processor: new (options: { processorOptions?: unknown }) => AudioWorkletProcessor): void;

/** A stretcher's setup, from stem-player.ts: the stems it plays, and the ones behind its gate. */
export interface StretcherSpec {
	name: string;
	stems: string[];
	/** Stems whose sound from this stretcher goes through its `gate` line (the drums, out of key changes). */
	gated: string[];
	/** Block and interval in ms, and whether the work is spread over the interval (signalsmith-transport.ts LIVE_CONFIG). */
	config: { blockMs: number; intervalMs: number; splitComputation: boolean };
}

export interface SongEngineOptions {
	stems: string[];
	stretchers: StretcherSpec[];
}

/** What song-engine.ts and signalsmith-transport.ts send. */
export type SongEngineMessage =
	| { type: 'chunk'; stem: string; chunk: Chunk }
	| { type: 'keep'; ranges: [number, number][] }
	/**
	 * Lays a group's new voices from `release` on; the ones it was playing fade out over
	 * `releaseFrames` from there. A group plays its `stems` (all of them when null).
	 */
	| { type: 'voices'; group: string; stems: string[] | null; voices: FrameVoice[]; release: number; releaseFrames: number }
	| { type: 'stop'; group: string; release: number; releaseFrames: number }
	/** Replaces a stretcher's changes still to come (stretch-timeline.ts). */
	| { type: 'schedule'; stretcher: string; changes: StretchChange[] }
	/** An AudioParam call on a stretcher's fade, or on its gate. */
	| { type: 'gain'; stretcher: string; line: 'fade' | 'gate'; call: GainCall };

/** What the engine answers once, after it has loaded the stretchers. */
export type SongEngineReply = { type: 'ready' } | { type: 'failed'; message: string };

interface Group {
	voices: FrameVoice[];
	stems: Set<string> | null;
}

/** A stretcher's timed changes and gains, kept from the start even before its WASM is loaded. */
interface StretchLines {
	timeline: StretchTimeline;
	fade: GainLine;
	gate: GainLine;
}

/** The engine's sound work for one stretcher. */
class Stretcher {
	readonly #channels: number;
	readonly #length: number;
	readonly #inLatency: number;
	readonly #outLatency: number;
	readonly #pointer: number;
	#memory: ArrayBuffer | null = null;
	#ins: Float32Array[] = [];
	#outs: Float32Array[] = [];
	/** Output indexes of its stems, and which of them are gated. */
	readonly #slots: number[];
	readonly #gated: boolean[];
	/** Samples of silence it has been given since it last played; past twice its buffer it rests. */
	#quiet = Infinity;
	readonly #fades = new Float32Array(128);
	readonly #gates = new Float32Array(128);

	constructor(
		private readonly wasm: StretchWasm,
		readonly spec: StretcherSpec,
		stems: readonly string[],
		private readonly lines: StretchLines
	) {
		this.#channels = spec.stems.length * 2;
		const block = Math.round((spec.config.blockMs / 1000) * sampleRate);
		const interval = Math.round((spec.config.intervalMs / 1000) * sampleRate);
		wasm._main();
		wasm._configure(this.#channels, block, interval, spec.config.splitComputation);
		wasm._reset();
		wasm._setFormantSemitones(0, false);
		wasm._setFormantBase(0);
		// Longer than one block, so every block can seek (the package's own `updateBuffers`).
		this.#length = wasm._inputLatency() + wasm._outputLatency();
		this.#inLatency = wasm._inputLatency() / sampleRate;
		this.#outLatency = wasm._outputLatency() / sampleRate;
		this.#pointer = wasm._setBuffers(this.#channels, this.#length);
		this.#slots = spec.stems.map((stem) => stems.indexOf(stem));
		this.#gated = spec.stems.map((stem) => spec.gated.includes(stem));
	}

	/** Views on the WASM memory, made again only if it grew. */
	#views(): void {
		const memory = (this.wasm.exports?.memory.buffer ?? this.wasm.HEAP8!.buffer) as ArrayBuffer;
		if (memory === this.#memory) return;
		this.#memory = memory;
		const bytes = this.#length * 4;
		this.#ins = [];
		this.#outs = [];
		for (let c = 0; c < this.#channels; c++) {
			this.#ins.push(new Float32Array(memory, this.#pointer + bytes * c, this.#length));
			this.#outs.push(new Float32Array(memory, this.#pointer + bytes * (c + this.#channels), this.#length));
		}
	}

	/** Adds this block of its sound into the stems' outputs. */
	process(window: StemWindow, frames: number, outputs: Float32Array[][]): void {
		const heard = currentTime + this.#outLatency;
		const segment = this.lines.timeline.at(heard);
		this.lines.fade.forget(currentTime);
		this.lines.gate.forget(currentTime);
		const wasm = this.wasm;
		this.#views();
		if (!segment.active) {
			// Stopped, it is given silence, as the package's worklet does, so the sound already inside it
			// (its latency) still comes out on time and it is empty when it next starts. Once that is
			// out it rests: nothing to work out at the song's own key and tempo.
			if (this.#quiet >= 2 * this.#length) return;
			for (const input of this.#ins) input.fill(0, 0, frames);
			wasm._process(frames, frames);
			this.#quiet += frames;
		} else {
			this.#quiet = 0;
			wasm._setTransposeSemitones(segment.semitones, 8000 / sampleRate);
			const end = Math.round((this.lines.timeline.inputAt(heard) + this.#inLatency) * sampleRate);
			const start = end - this.#length;
			for (let i = 0; i < this.spec.stems.length; i++) window.copy(this.spec.stems[i], start, this.#length, this.#ins[2 * i], this.#ins[2 * i + 1]);
			// Seeking every block, so the input needs no rate-dependent size (the package's own way).
			wasm._seek(this.#length, segment.rate);
			wasm._process(0, frames);
		}
		this.#views();
		let gatedNeeded = false;
		for (let k = 0; k < frames; k++) {
			const t = currentTime + k / sampleRate;
			this.#fades[k] = this.lines.fade.valueAt(t);
		}
		for (const g of this.#gated) gatedNeeded ||= g;
		if (gatedNeeded) for (let k = 0; k < frames; k++) this.#gates[k] = this.#fades[k] * this.lines.gate.valueAt(currentTime + k / sampleRate);
		for (let i = 0; i < this.#slots.length; i++) {
			const out = outputs[this.#slots[i]];
			if (!out?.[0]) continue;
			const gains = this.#gated[i] ? this.#gates : this.#fades;
			const left = this.#outs[2 * i];
			const right = this.#outs[2 * i + 1];
			const outLeft = out[0];
			const outRight = out[1] ?? out[0];
			for (let k = 0; k < frames; k++) {
				outLeft[k] += left[k] * gains[k];
				if (outRight !== outLeft) outRight[k] += right[k] * gains[k];
			}
		}
	}
}

class SongEngineProcessor extends AudioWorkletProcessor {
	readonly #window = new StemWindow();
	readonly #stems: string[];
	readonly #groups = new Map<string, Group>();
	readonly #specs: StretcherSpec[];
	readonly #lines = new Map<string, StretchLines>();
	readonly #stretchers = new Map<string, Stretcher>();
	#loading = false;
	/** Reused every block, so the audio thread makes no garbage. */
	readonly #map = new Map<string, [Float32Array, Float32Array]>();
	readonly #some = new Map<string, [Float32Array, Float32Array]>();
	readonly #spare = new Float32Array(128);

	constructor(options: { processorOptions?: unknown }) {
		super(options);
		const { stems, stretchers } = options.processorOptions as SongEngineOptions;
		this.#stems = stems;
		this.#specs = stretchers;
		for (const spec of stretchers) this.#lines.set(spec.name, { timeline: new StretchTimeline(), fade: new GainLine(1), gate: new GainLine(1) });
		this.port.onmessage = (event: MessageEvent<SongEngineMessage>) => this.#take(event.data);
	}

	/**
	 * Starts one WASM stretcher per spec the first time one is asked to play: at the song's own key
	 * and tempo none is needed, and each holds a few MB. Loading took 5 to 12 ms in our own test,
	 * well inside the AHEAD a change is sent with (signalsmith-transport.ts). Until then, or if it
	 * fails, the engine plays the song as it is.
	 */
	async #load(): Promise<void> {
		if (this.#loading) return;
		this.#loading = true;
		try {
			for (const spec of this.#specs) this.#stretchers.set(spec.name, new Stretcher(await SignalsmithModule(), spec, this.#stems, this.#lines.get(spec.name)!));
			this.port.postMessage({ type: 'ready' } satisfies SongEngineReply);
		} catch (error) {
			this.#stretchers.clear();
			this.port.postMessage({ type: 'failed', message: error instanceof Error ? error.message : String(error) } satisfies SongEngineReply);
		}
	}

	#take(message: SongEngineMessage): void {
		switch (message.type) {
			case 'chunk':
				this.#window.add(message.stem, message.chunk);
				break;
			case 'keep':
				this.#window.keep(message.ranges);
				break;
			case 'voices': {
				const group = this.#group(message.group);
				group.voices = [...released(group.voices, message.release, message.releaseFrames), ...message.voices];
				group.stems = message.stems ? new Set(message.stems) : null;
				break;
			}
			case 'stop': {
				const group = this.#group(message.group);
				group.voices = released(group.voices, message.release, message.releaseFrames);
				break;
			}
			case 'schedule':
				this.#lines.get(message.stretcher)?.timeline.set(message.changes, currentTime);
				if (message.changes.some((c) => c.active)) void this.#load();
				break;
			case 'gain': {
				const lines = this.#lines.get(message.stretcher);
				if (lines) applyGainCall(message.line === 'fade' ? lines.fade : lines.gate, message.call);
				break;
			}
		}
	}

	#group(name: string): Group {
		let group = this.#groups.get(name);
		if (!group) this.#groups.set(name, (group = { voices: [], stems: null }));
		return group;
	}

	process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
		const frames = outputs[0]?.[0]?.length ?? 128;
		const map = this.#map;
		for (let i = 0; i < this.#stems.length; i++) {
			const [left, right] = outputs[i] ?? [];
			if (!left) continue;
			left.fill(0);
			right?.fill(0);
			let pair = map.get(this.#stems[i]);
			if (!pair) map.set(this.#stems[i], (pair = [left, left]));
			pair[0] = left;
			pair[1] = right ?? this.#spare.subarray(0, frames);
		}
		for (const group of this.#groups.values()) {
			if (group.voices.length === 0) continue;
			let outputs = map;
			if (group.stems) {
				this.#some.clear();
				for (const [stem, pair] of map) if (group.stems.has(stem)) this.#some.set(stem, pair);
				outputs = this.#some;
			}
			this.#window.render(currentFrame, frames, group.voices, outputs);
			if (group.voices.some((v) => voiceDone(v, currentFrame + frames))) group.voices = group.voices.filter((v) => !voiceDone(v, currentFrame + frames));
		}
		for (const stretcher of this.#stretchers.values()) stretcher.process(this.#window, frames, outputs);
		return true;
	}
}

/** The voices still to be heard, each let go from `release` (one already let go earlier keeps its own). */
function released(voices: readonly FrameVoice[], release: number, releaseFrames: number): FrameVoice[] {
	return voices
		.filter((v) => !voiceDone(v, currentFrame))
		.map((v) => (v.release !== undefined && v.release <= release ? v : { ...v, release, releaseFrames }));
}

registerProcessor('songbird-song-engine', SongEngineProcessor);
