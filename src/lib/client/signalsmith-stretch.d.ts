/**
 * Types for the parts of signalsmith-stretch 1.3.2 (MIT) that Songbird uses. The package ships no
 * types; the API is from its README (https://unpkg.com/signalsmith-stretch@1.3.2/README.md).
 */
declare module 'signalsmith-stretch' {
	export interface StretchChange {
		/** AudioContext time for the change; the node compensates for its own latency. */
		output?: number;
		/**
		 * 1.3.2's worklet drops the changes timed from here on, and every change before this one
		 * (stretch-feed.ts). Songbird leaves it out.
		 */
		outputTime?: number;
		active?: boolean;
		/** Position in the loaded buffers, in seconds. */
		input?: number;
		rate?: number;
		semitones?: number;
		tonalityHz?: number;
		formantSemitones?: number;
		formantCompensation?: boolean;
		formantBaseHz?: number;
		loopStart?: number;
		loopEnd?: number;
	}
	export interface StretchNode extends AudioWorkletNode {
		/** Playback position in the loaded buffers, in seconds, updated from the worklet. */
		inputTime: number;
		schedule(change: StretchChange): Promise<void>;
		start(when?: number): Promise<void>;
		stop(when?: number): Promise<void>;
		addBuffers(channels: Float32Array[]): Promise<number>;
		dropBuffers(toSeconds?: number): Promise<unknown>;
		latency(): Promise<number>;
		configure(options: { blockMs?: number | null; intervalMs?: number; splitComputation?: boolean; preset?: 'default' | 'cheaper' }): Promise<void>;
	}
	export default function SignalsmithStretch(context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>;
}
