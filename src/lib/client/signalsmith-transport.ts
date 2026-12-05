/**
 * Key and tempo change on the stage with Signalsmith Stretch (MIT, signalsmith-stretch 1.3.2, a
 * WASM AudioWorklet): the `live` and `live-light` engines of key-tempo.ts.
 *
 *   vocals, bass, other -> one stretcher (key + tempo) -> fade -> splitter -> each stem's output
 *   drums               -> played as they are (a plain transport) at 1.00x, or a second
 *                          stretcher at 0 semitones at other tempos (drums are never
 *                          pitch-shifted, key-tempo.ts)
 *
 * At the song's own key and tempo (0 semitones, 1.00x) every stem is played as it is, with no
 * stretcher at all. The stretcher is a phase vocoder: even at 1.00x it keeps each part's spectrum
 * but rebuilds its phases, so its output no longer lines up sample for sample with the drums
 * played as they are, and the parts stop adding back up to the recording. Measured 2026-12-05 in
 * Chromium on a song clip: same level in every octave band (within 0.1 dB), but only 0.13
 * correlation with the input waveform (thread "Fix songs sounding wrong after prep").
 *
 * The stem faders sit after the transport (stem-player.ts), so they stay instant; only a key or
 * tempo change waits for the stretcher's latency (about 120 ms). The node "compensates for its own
 * latency" when changes are scheduled ahead (https://unpkg.com/signalsmith-stretch@1.3.2/README.md),
 * so every change here is scheduled AHEAD seconds out, and the plain drums started at the same
 * audio-clock time line up with it.
 *
 * Skipped intros and breaks (trim.ts PlayPlan): the stretchers jump to each kept piece in the
 * middle of its crossfade, and fade out a faded ending; the plain drums use the crossfades.
 *
 * Research behind the choice: "Key and tempo change for Songbird",
 * https://claude.ai/artifact/TNQfcbpWuY5gLC7eZSamHv
 */
import type { PlayPlan, StemTransport } from '#lib/core/ports.ts';
import { stemRoute, type KeyTempoSettings } from '#lib/core/playback/key-tempo.ts';
import { playedTimeAt, songTimeAt } from '#lib/core/playback/trim.ts';
import type { StretchChange, StretchNode } from 'signalsmith-stretch';
import { RESTART_FADE, voicesFor } from './voices.ts';

/** How far ahead changes are scheduled: the 120 ms latency plus room for the message to arrive. */
export const AHEAD = 0.2;

/** Makes a stretcher node; the default loads the signalsmith-stretch worklet. Tests pass a fake. */
export type StretchFactory = (context: BaseAudioContext, options: AudioWorkletNodeOptions) => Promise<StretchNode>;

/** Plays stems as they are; `stop(when)` fades out from that time so a stretcher can take over. */
export interface DirectTransport extends StemTransport {
	stop(when?: number): void;
}

/**
 * Sends one change. signalsmith-stretch 1.3.2 drops the changes scheduled after a new one by the
 * key `outputTime`, not the `output` its README names, so without it every change dropped all
 * pending ones, now or later (our reading of SignalsmithStretch.mjs, `schedule` in the worklet).
 * Sending both keeps the README's behaviour: only later changes are dropped.
 */
function schedule(node: StretchNode, change: StretchChange): void {
	void node.schedule(change.output === undefined ? change : { ...change, outputTime: change.output });
}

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

interface Stretcher {
	node: StretchNode;
	/** For a faded ending, and to come back up after one. */
	fade: GainNode;
	/** The shifting one gets the key and formant setting; the drum one stays at 0 semitones. */
	shifts: boolean;
}

/** One stretcher for a group of stereo stems, split back into one output per stem. */
async function stretcherFor(
	context: BaseAudioContext,
	factory: StretchFactory,
	stems: readonly string[],
	buffers: ReadonlyMap<string, AudioBuffer>,
	outputs: ReadonlyMap<string, AudioNode>,
	settings: KeyTempoSettings,
	shifts: boolean
): Promise<Stretcher> {
	const channels = stems.length * 2;
	// One input, left unconnected. With none, signalsmith-stretch 1.3.2 reads `inputList[0].length`
	// while stopped, throws in its worklet and goes silent for good: every stem but the drums was
	// lost (seen in Chromium as a processorerror, "Cannot read properties of undefined").
	const node = await factory(context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [channels] });
	node.onprocessorerror = () => console.error('Key and tempo engine stopped with an error');
	if (settings.engine === 'live-light') await node.configure({ blockMs: null, preset: 'cheaper' });
	await node.addBuffers(stems.flatMap((stem) => stereo(buffers.get(stem)!)));
	const fade = context.createGain();
	const splitter = context.createChannelSplitter(channels);
	node.connect(fade);
	fade.connect(splitter);
	stems.forEach((stem, i) => {
		const merger = context.createChannelMerger(2);
		splitter.connect(merger, 2 * i, 0);
		splitter.connect(merger, 2 * i + 1, 1);
		merger.connect(outputs.get(stem)!);
	});
	return { node, fade, shifts };
}

export class SignalsmithTransport implements StemTransport {
	#playing = false;
	#startedAt = 0;
	#offset = 0;
	#plan: PlayPlan | undefined;
	#playedAtStart = 0;
	#key = 0;
	#rate = 1;

	private constructor(
		private readonly context: BaseAudioContext,
		private readonly settings: KeyTempoSettings,
		private readonly direct: DirectTransport | null,
		/** Every stem played as it is, for the song's own key and tempo. */
		private readonly whole: DirectTransport,
		private readonly shifter: Stretcher | null,
		private readonly keeper: Stretcher | null
	) {}

	/**
	 * Loads the worklet and the stems. Throws when the WebView has no AudioWorklet; the player then
	 * falls back to plain playback. `makeDirect` plays stems as they are: the ones kept in key, and
	 * all of them at the song's own key and tempo.
	 */
	static async create(
		context: BaseAudioContext,
		buffers: ReadonlyMap<string, AudioBuffer>,
		outputs: ReadonlyMap<string, AudioNode>,
		settings: KeyTempoSettings,
		makeDirect: (kept: ReadonlyMap<string, AudioBuffer>) => DirectTransport,
		factory?: StretchFactory
	): Promise<SignalsmithTransport> {
		const make = factory ?? ((await import('signalsmith-stretch')).default as StretchFactory);
		const { shifted, kept } = splitStems([...buffers.keys()], settings);
		const shifter = shifted.length ? await stretcherFor(context, make, shifted, buffers, outputs, settings, true) : null;
		const keeper = kept.length ? await stretcherFor(context, make, kept, buffers, outputs, settings, false) : null;
		const direct = kept.length ? makeDirect(new Map(kept.map((stem) => [stem, buffers.get(stem)!]))) : null;
		return new SignalsmithTransport(context, settings, direct, makeDirect(buffers), shifter, keeper);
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
	start(contextTime: number, songSeconds: number, plan?: PlayPlan): void {
		// A countdown (negative song time) is a later start from the top.
		if (songSeconds < 0) [contextTime, songSeconds] = [contextTime - songSeconds / this.#rate, 0];
		const when = Math.max(contextTime, this.context.currentTime + AHEAD);
		const from = songSeconds + (when - contextTime) * this.#rate;
		const voices = voicesFor(plan, when, from, this.#rate);
		const neutral = this.#key === 0 && this.#rate === 1;
		const stretchers = neutral ? [] : this.#rate === 1 ? [this.shifter] : [this.shifter, this.keeper];
		for (const stretcher of [this.shifter, this.keeper]) {
			if (!stretcher) continue;
			const { node, fade } = stretcher;
			if (!stretchers.includes(stretcher)) {
				// Not needed now: fade out what it was playing as the plain stems come in.
				fade.gain.cancelScheduledValues(when);
				fade.gain.setValueAtTime(1, when);
				fade.gain.linearRampToValueAtTime(0, when + RESTART_FADE);
				schedule(node, { output: when + RESTART_FADE, active: false });
				continue;
			}
			fade.gain.cancelScheduledValues(when);
			fade.gain.setValueAtTime(1, when);
			if (voices.length === 0) {
				schedule(node, { output: when, active: false });
				continue;
			}
			voices.forEach((voice, k) => {
				// Each later piece is jumped to in the middle of its crossfade, where songTimeAt jumps.
				const into = k === 0 ? 0 : voice.fadeIn / 2;
				schedule(node, {
					output: voice.at + into,
					input: voice.offset + into * this.#rate,
					rate: this.#rate,
					semitones: stretcher.shifts ? this.#key : 0,
					...(stretcher.shifts ? { formantCompensation: this.settings.formant } : {}),
					active: true
				});
			});
			const last = voices[voices.length - 1];
			if (last.stop !== null) {
				if (last.fadeOut > 0) {
					fade.gain.setValueAtTime(1, last.stop - last.fadeOut);
					fade.gain.linearRampToValueAtTime(0, last.stop);
				}
				schedule(node, { output: last.stop, active: false });
			}
		}
		if (neutral) {
			this.direct?.stop(when);
			this.whole.start(when, from, plan);
		} else if (this.#rate === 1) {
			this.whole.stop(when);
			this.direct?.start(when, from, plan);
		} else {
			this.whole.stop(when);
			this.direct?.stop(when);
		}
		this.#startedAt = when;
		this.#offset = voices[0]?.offset ?? from;
		this.#plan = plan;
		this.#playedAtStart = plan ? (playedTimeAt(plan, this.#offset) ?? 0) : 0;
		this.#playing = voices.length > 0;
	}

	stop(): void {
		this.direct?.stop();
		this.whole.stop();
		if (this.#playing) {
			for (const stretcher of [this.shifter, this.keeper]) if (stretcher) schedule(stretcher.node, { active: false });
		}
		this.#playing = false;
	}

	/**
	 * Key change in semitones, heard about AHEAD seconds later. Drums never move. The whole schedule
	 * is laid again from that point, since a new change drops the stretcher's later ones (the
	 * skipped parts of a trim plan).
	 */
	setKey(semitones: number): boolean {
		if (semitones === this.#key) return true;
		this.#key = semitones;
		if (this.#playing) {
			const when = this.context.currentTime + AHEAD;
			this.start(when, this.#songAt(when), this.#plan);
		}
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
		const at = this.#songAt(when);
		this.#rate = rate;
		this.start(when, at, this.#plan);
		return true;
	}

	songTime(): number | null {
		return this.#playing ? this.#songAt(this.context.currentTime) : null;
	}

	/** Original song time at audio time `time`, from the last start. */
	#songAt(time: number): number {
		const played = (time - this.#startedAt) * this.#rate;
		if (!this.#plan || played < 0) return this.#offset + played;
		return songTimeAt(this.#plan, this.#playedAtStart + played);
	}

	/** Lets go of the worklets and their copies of the stems. */
	dispose(): void {
		this.stop();
		this.direct?.dispose?.();
		this.whole.dispose?.();
		for (const stretcher of [this.shifter, this.keeper]) {
			if (!stretcher) continue;
			stretcher.node.dropBuffers();
			stretcher.node.disconnect();
			stretcher.fade.disconnect();
		}
	}
}
