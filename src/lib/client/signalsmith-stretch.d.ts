/**
 * Types for the part of signalsmith-stretch 1.3.2 (MIT) that Songbird uses: the WASM stretcher
 * itself, which the package's patch (patches/signalsmith-stretch@1.3.2.patch) exports as
 * `SignalsmithModule` so the song engine's own worklet can run it (song-engine.worklet.ts). The
 * package ships no types; the functions are the ones its own worklet calls (`configure`,
 * `updateBuffers` and `process` in SignalsmithStretch.mjs).
 */
declare module 'signalsmith-stretch' {
	export interface StretchWasm {
		_main(): void;
		/** Channels, block and interval in samples, and whether the work is spread over the interval. */
		_configure(channels: number, blockSamples: number, intervalSamples: number, splitComputation: boolean): void;
		_reset(): void;
		/** Makes the input and output buffers (each channel `length` floats, inputs first) and returns where they start. */
		_setBuffers(channels: number, length: number): number;
		_inputLatency(): number;
		_outputLatency(): number;
		/** Semitones, and the tonality limit as a share of the sample rate. */
		_setTransposeSemitones(semitones: number, tonality: number): void;
		_setFormantSemitones(semitones: number, compensate: boolean): void;
		_setFormantBase(base: number): void;
		/** Takes `length` input samples from the buffers as the place to play from, at `rate`. */
		_seek(length: number, rate: number): void;
		_process(inputLength: number, outputLength: number): void;
		HEAP8?: Int8Array;
		exports?: { memory: WebAssembly.Memory };
	}
	export function SignalsmithModule(): Promise<StretchWasm>;
}
