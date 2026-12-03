/**
 * Key and tempo change on the stage with Signalsmith Stretch (MIT, signalsmith-stretch 1.3.2, a
 * WASM AudioWorklet): the `live` and `live-light` engines of key-tempo.ts.
 *
 *   vocals, bass, other -> one stretcher (key + tempo) -> splitter -> each stem's own output
 *   drums               -> played as they are, or a second stretcher at 0 semitones when the
 *                          tempo is not 1.00x (drums are never pitch-shifted, key-tempo.ts)
 *
 * The stem faders sit after the transport (stem-player.ts), so they stay instant; only a key or
 * tempo change waits for the stretcher's latency (about 120 ms). The node "compensates for its own
 * latency" when changes are scheduled ahead (https://unpkg.com/signalsmith-stretch@1.3.2/README.md),
 * so every change here is scheduled AHEAD seconds out, and plain drum sources started at the same
 * audio-clock time line up with it.
 *
 * Research behind the choice: "Key and tempo change for Songbird",
 * https://claude.ai/artifact/TNQfcbpWuY5gLC7eZSamHv
 */
import type { PlayPlan, StemTransport } from '#lib/core/ports.ts';
import { stemRoute, type KeyTempoSettings } from '#lib/core/key-tempo.ts';
import type { StretchNode } from 'signalsmith-stretch';

/** How far ahead changes are scheduled: the 120 ms latency plus room for the message to arrive. */
export const AHEAD = 0.2;

/** Makes a stretcher node; the default loads the signalsmith-stretch worklet. Tests pass a fake. */
export type StretchFactory = (context: BaseAudioContext, options: AudioWorkletNodeOptions) => Promise<StretchNode>;
type Factory = StretchFactory;

/** Which stems go through the shifting stretcher and which are kept in key. Pure, for tests. */
export function splitStems(stems: readonly string[], settings: KeyTempoSettings): { shifted: string[]; kept: string[] } {
	// A stem is "kept" when it is played direct at 1.00x; at any other rate it is only stretched.
	const kept = stems.filter((stem) => stemRoute(stem, settings, 1) === 'direct');
	return { shifted: stems.filter((stem) => !kept.includes(stem)), kept };
}

/** A stem's two channels; a mono stem plays its one channel on both sides. */
function stereo(buffer: AudioBuffer): [Float32Array, Float32Array] {
	const left = buffer.getChannelData(0);
	return [left, buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left];
}

/** One stretcher for a group of stereo stems, split back into one output per stem. */
async function stretcherFor(
	context: BaseAudioContext,
	factory: Factory,
	stems: readonly string[],
	buffers: ReadonlyMap<string, AudioBuffer>,
	outputs: ReadonlyMap<string, AudioNode>,
	settings: KeyTempoSettings
): Promise<StretchNode> {
	const channels = stems.length * 2;
	const node = await factory(context, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [channels] });
	if (settings.engine === 'live-light') await node.configure({ blockMs: null, preset: 'cheaper' });
	await node.addBuffers(stems.flatMap((stem) => stereo(buffers.get(stem)!)));
	const splitter = context.createChannelSplitter(channels);
	node.connect(splitter);
	stems.forEach((stem, i) => {
		const merger = context.createChannelMerger(2);
		splitter.connect(merger, 2 * i, 0);
		splitter.connect(merger, 2 * i + 1, 1);
		merger.connect(outputs.get(stem)!);
	});
	return node;
}

export class SignalsmithTransport implements StemTransport {
	#direct: AudioBufferSourceNode[] = [];
	#playing = false;
	#startedAt = 0;
	#offset = 0;
	#key = 0;
	#rate = 1;

	private constructor(
		private readonly context: BaseAudioContext,
		private readonly buffers: ReadonlyMap<string, AudioBuffer>,
		private readonly outputs: ReadonlyMap<string, AudioNode>,
		private readonly settings: KeyTempoSettings,
		private readonly kept: readonly string[],
		private readonly shifter: StretchNode | null,
		private readonly keeper: StretchNode | null
	) {}

	/**
	 * Loads the worklet and the stems. Throws when the WebView has no AudioWorklet; the player then
	 * falls back to plain playback.
	 */
	static async create(
		context: BaseAudioContext,
		buffers: ReadonlyMap<string, AudioBuffer>,
		outputs: ReadonlyMap<string, AudioNode>,
		settings: KeyTempoSettings,
		factory?: Factory
	): Promise<SignalsmithTransport> {
		const make = factory ?? ((await import('signalsmith-stretch')).default as Factory);
		const { shifted, kept } = splitStems([...buffers.keys()], settings);
		const shifter = shifted.length ? await stretcherFor(context, make, shifted, buffers, outputs, settings) : null;
		const keeper = kept.length ? await stretcherFor(context, make, kept, buffers, outputs, settings) : null;
		return new SignalsmithTransport(context, buffers, outputs, settings, kept, shifter, keeper);
	}

	get key(): number {
		return this.#key;
	}

	get rate(): number {
		return this.#rate;
	}

	/**
	 * Plays from `songSeconds` at `contextTime` (or AHEAD from now, if sooner). While playing, the
	 * old sound carries on until the new start, so a resync or tempo change has no gap.
	 */
	start(contextTime: number, songSeconds: number, _plan?: PlayPlan): void {
		const now = this.context.currentTime;
		const when = Math.max(contextTime, now + AHEAD);
		const input = songSeconds + (when - contextTime) * this.#rate;
		// A countdown (negative input) starts that much later, at the very beginning.
		const at = when + Math.max(0, -input) / this.#rate;
		const from = Math.max(0, input);
		this.#endDirect(when);
		const nodes = this.#rate === 1 ? [this.shifter] : [this.shifter, this.keeper];
		if (at > when) for (const node of nodes) node?.schedule({ output: when, active: false });
		this.shifter?.schedule({
			output: at,
			input: from,
			rate: this.#rate,
			semitones: this.#key,
			formantCompensation: this.settings.formant,
			active: true
		});
		if (this.#rate === 1) {
			this.keeper?.schedule({ output: when, active: false });
			this.#startDirect(at, from);
		} else {
			this.keeper?.schedule({ output: at, input: from, rate: this.#rate, semitones: 0, active: true });
		}
		this.#startedAt = when;
		this.#offset = input;
		this.#playing = true;
	}

	#startDirect(at: number, from: number): void {
		for (const stem of this.kept) {
			const buffer = this.buffers.get(stem)!;
			if (from >= buffer.duration) continue;
			const source = this.context.createBufferSource();
			source.buffer = buffer;
			source.connect(this.outputs.get(stem)!);
			source.onended = () => {
				source.disconnect();
				this.#direct = this.#direct.filter((s) => s !== source);
			};
			source.start(at, from);
			this.#direct.push(source);
		}
	}

	/** Ends the drums played as they are at `when` (a later stop() call replaces the time). */
	#endDirect(when: number): void {
		for (const source of this.#direct) {
			try {
				source.stop(when);
			} catch {
				// Never started or already stopped.
			}
		}
	}

	stop(): void {
		this.#endDirect(this.context.currentTime);
		if (this.#playing) {
			this.shifter?.schedule({ active: false });
			this.keeper?.schedule({ active: false });
		}
		this.#playing = false;
	}

	/** Key change in semitones, heard about AHEAD seconds later. Drums never move. */
	setKey(semitones: number): boolean {
		this.#key = semitones;
		if (this.#playing) this.shifter?.schedule({ output: this.context.currentTime + AHEAD, semitones });
		return true;
	}

	/**
	 * A new tempo. Playing on from the same song point with the new rate: drums may switch between
	 * played-as-is and stretched, so everything restarts together AHEAD seconds out.
	 */
	setRate(rate: number): boolean {
		if (rate === this.#rate) return true;
		if (!this.#playing) {
			this.#rate = rate;
			return true;
		}
		const when = this.context.currentTime + AHEAD;
		const at = this.#offset + (when - this.#startedAt) * this.#rate;
		this.#rate = rate;
		this.start(when, at);
		return true;
	}

	songTime(): number | null {
		if (!this.#playing) return null;
		return this.#offset + (this.context.currentTime - this.#startedAt) * this.#rate;
	}

	/** Lets go of the worklets and their copies of the stems. */
	dispose(): void {
		this.stop();
		for (const source of this.#direct) source.disconnect();
		this.#direct = [];
		for (const node of [this.shifter, this.keeper]) {
			if (!node) continue;
			node.dropBuffers();
			node.disconnect();
		}
	}
}
