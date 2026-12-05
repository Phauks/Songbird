/**
 * The AudioWorklet that runs Automatic mute (a noise gate) or Softer S sounds (a de-esser) for one
 * mic. The sound work is in src/lib/core/sound/dynamics.ts, so tests run it without a browser; this
 * file only feeds it blocks of samples. The mic engine (mic-monitor.ts) loads it as a URL from the
 * build and switches its step on or off with a message.
 */
import { DeEsser, Gate, type DynamicsKind, type DynamicsMessage } from '#lib/core/sound/dynamics.ts';

// The AudioWorklet global scope (https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletGlobalScope).
declare const sampleRate: number;
declare class AudioWorkletProcessor {
	readonly port: MessagePort;
	constructor(options?: { processorOptions?: unknown });
}
declare function registerProcessor(name: string, processor: new (options: { processorOptions?: unknown }) => AudioWorkletProcessor): void;

class MicDynamics extends AudioWorkletProcessor {
	#step: Gate | DeEsser;

	constructor(options: { processorOptions?: unknown }) {
		super(options);
		const kind = (options.processorOptions as { kind?: DynamicsKind } | undefined)?.kind;
		this.#step = kind === 'deEss' ? new DeEsser(sampleRate) : new Gate(sampleRate);
		this.port.onmessage = (event: MessageEvent<DynamicsMessage>) => {
			this.#step.on = event.data.on;
		};
	}

	process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
		const input = inputs[0]?.[0];
		const output = outputs[0]?.[0];
		if (!output) return true;
		if (!input) {
			output.fill(0);
			return true;
		}
		output.set(input);
		this.#step.process(output);
		return true;
	}
}

registerProcessor('songbird-mic-dynamics', MicDynamics);
