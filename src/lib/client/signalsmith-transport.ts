/**
 * Key and tempo change on the stage with Signalsmith Stretch (MIT, signalsmith-stretch 1.3.2, a
 * WASM AudioWorklet): the `live` transport of key-tempo.ts.
 *
 *   every part -> one shared stretcher (key + tempo) -> fade -> splitter -> each stem's output
 *   drums      -> with a key change, their channels from the shared stretcher are faded out
 *                 (a gate) and they play as they are at 1.00x, or on a stretcher of their own
 *                 at 0 semitones at other tempos (drums are never pitch-shifted, key-tempo.ts
 *                 stemRoute). With only the tempo changed they stay in the shared stretcher.
 *
 * One shared stretcher, not one per part: the stretcher locks each frequency's phase across its
 * channels to the loudest one (signalsmith-stretch.h, processSpectrum), and separated parts share
 * some of each other's sound, so stretched together they stay in step. Stretched one by one they
 * came out 0.3 to 0.9 dB further from the original's spectrum (our own measurement on two songs
 * split into six parts, thread "Fix key and tempo changes sounding bad", 2026-12-05).
 *
 * At the song's own key and tempo (0 semitones, 1.00x) every stem is played as it is, with no
 * stretcher at all. The stretcher is a phase vocoder: even at 1.00x it keeps each part's spectrum
 * but rebuilds its phases, so its output no longer lines up sample for sample with the drums
 * played as they are, and the parts stop adding back up to the recording. Measured 2026-12-05 in
 * Chromium on a song clip: same level in every octave band (within 0.1 dB), but only 0.13
 * correlation with the input waveform (thread "Fix songs sounding wrong after prep").
 *
 * The stem faders sit after the transport (stem-player.ts), so they stay instant; only a key or
 * tempo change waits for the stretcher's latency (about 150 ms). The node "compensates for its own
 * latency" when changes are scheduled ahead (https://unpkg.com/signalsmith-stretch@1.3.2/README.md),
 * so every change here is scheduled AHEAD seconds out, and the plain drums started at the same
 * audio-clock time line up with it. Its worklet keeps only one waiting change, so a list of them
 * (the pieces of a trim plan) is sent one at a time by stretch-feed.ts.
 *
 * Skipped intros and breaks (trim.ts PlayPlan): the stretchers jump to each kept piece in the
 * middle of its crossfade, and fade out a faded ending; the plain drums use the crossfades.
 *
 * Research behind the choice: "Key and tempo change for Songbird",
 * https://claude.ai/artifact/TNQfcbpWuY5gLC7eZSamHv
 */
import type { PlayPlan, StemTransport } from '#lib/core/ports.ts';
import { stemRoute } from '#lib/core/playback/key-tempo.ts';
import { playedTimeAt, songTimeAt } from '#lib/core/playback/trim.ts';
import type { StretchChange, StretchNode } from 'signalsmith-stretch';
import { browserClock, StretchFeed, type FeedClock } from './stretch-feed.ts';
import { RESTART_FADE, voicesFor } from './voices.ts';

/** How far ahead changes are scheduled: the 150 ms latency plus room for the message to arrive. */
export const AHEAD = 0.2;

/**
 * The default preset's block and interval (`presetDefault` in signalsmith-stretch.h: 120 ms and
 * 30 ms) with the work spread over the interval (`splitComputation`). Without it each 30 ms step is
 * done in one 128-frame render quantum: with 14 channels, 9% of quanta took longer than the 2.7 ms
 * a quantum lasts (up to 8 ms), which can crackle on a slow device; spread, the slowest 1% took
 * 0.8 ms (our own timing of the worklet's process(), 2026-12-05). Same sound in our measurements;
 * latency 150 ms instead of 120 ms, still inside AHEAD.
 */
export const LIVE_CONFIG = { blockMs: 120, intervalMs: 30, splitComputation: true } as const;

/** Makes a stretcher node; the default loads the signalsmith-stretch worklet. Tests pass a fake. */
export type StretchFactory = (context: BaseAudioContext, options: AudioWorkletNodeOptions) => Promise<StretchNode>;

/** Plays stems as they are; `stop(when)` fades out from that time so a stretcher can take over. */
export interface DirectTransport extends StemTransport {
	stop(when?: number): void;
}

/** The stems kept in key: they leave the shared stretcher when the key moves. Pure, for tests. */
export function keptStems(stems: readonly string[]): string[] {
	return stems.filter((stem) => stemRoute(stem, 1, 1) === 'direct');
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
	/** The shared one gets the key; the drum one stays at 0 semitones. */
	shifts: boolean;
	/** Its timed changes, sent one at a time (stretch-feed.ts). */
	feed: StretchFeed;
	/** Gains on the outputs of `gated` stems (the shared stretcher's drums), closed with a key change. */
	gates: GainNode[];
}

/**
 * One stretcher for a group of stereo stems, split back into one output per stem. Stems in `gated`
 * go to their output through a gain the transport can close.
 */
async function stretcherFor(
	context: BaseAudioContext,
	factory: StretchFactory,
	stems: readonly string[],
	buffers: ReadonlyMap<string, AudioBuffer>,
	outputs: ReadonlyMap<string, AudioNode>,
	shifts: boolean,
	clock: FeedClock,
	gated: readonly string[] = []
): Promise<Stretcher> {
	const channels = stems.length * 2;
	// One input, left unconnected. With none, signalsmith-stretch 1.3.2 reads `inputList[0].length`
	// while stopped, throws in its worklet and goes silent for good: every stem but the drums was
	// lost (seen in Chromium as a processorerror, "Cannot read properties of undefined").
	const node = await factory(context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [channels] });
	node.onprocessorerror = () => console.error('Key and tempo engine stopped with an error');
	await node.configure(LIVE_CONFIG);
	await node.addBuffers(stems.flatMap((stem) => stereo(buffers.get(stem)!)));
	const fade = context.createGain();
	const splitter = context.createChannelSplitter(channels);
	node.connect(fade);
	fade.connect(splitter);
	const gates: GainNode[] = [];
	stems.forEach((stem, i) => {
		const merger = context.createChannelMerger(2);
		splitter.connect(merger, 2 * i, 0);
		splitter.connect(merger, 2 * i + 1, 1);
		if (gated.includes(stem)) {
			const gate = context.createGain();
			merger.connect(gate);
			gate.connect(outputs.get(stem)!);
			gates.push(gate);
		} else merger.connect(outputs.get(stem)!);
	});
	return { node, fade, shifts, feed: new StretchFeed((change) => void node.schedule(change), clock), gates };
}

export class SignalsmithTransport implements StemTransport {
	#playing = false;
	#startedAt = 0;
	#offset = 0;
	#plan: PlayPlan | undefined;
	#playedAtStart = 0;
	#key = 0;
	#rate = 1;
	/** Whether the shared stretcher's drums are heard (its gates open), as last scheduled. */
	#gatesOpen = true;

	private constructor(
		private readonly context: BaseAudioContext,
		/** The stems kept in key, played as they are while the key is changed at 1.00x. */
		private readonly direct: DirectTransport | null,
		/** Every stem played as it is, for the song's own key and tempo. */
		private readonly whole: DirectTransport,
		/** Every stem, at the room's key and tempo. */
		private readonly shared: Stretcher,
		/** The stems kept in key, at 0 semitones, while the key is changed at another tempo. */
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
		makeDirect: (kept: ReadonlyMap<string, AudioBuffer>) => DirectTransport,
		factory?: StretchFactory,
		clock: FeedClock = browserClock(context)
	): Promise<SignalsmithTransport> {
		const make = factory ?? ((await import('signalsmith-stretch')).default as StretchFactory);
		const stems = [...buffers.keys()];
		const kept = keptStems(stems);
		const shared = await stretcherFor(context, make, stems, buffers, outputs, true, clock, kept);
		const keeper = kept.length ? await stretcherFor(context, make, kept, buffers, outputs, false, clock) : null;
		const direct = kept.length ? makeDirect(new Map(kept.map((stem) => [stem, buffers.get(stem)!]))) : null;
		return new SignalsmithTransport(context, direct, makeDirect(buffers), shared, keeper);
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
		const neutral = this.#key === 0 && this.#rate === 1;
		// The stretcher needs AHEAD to line up with what it replaces; at the song's own key and tempo
		// only plain sources play, so they start as soon as asked (a play tap was 0.15 s slower, and
		// a resume skipped 0.15 s of the song, when every start waited AHEAD; thread "Fix slow, choppy
		// playback on phone", 2026-12-11).
		const when = Math.max(contextTime, this.context.currentTime + (neutral ? 0 : AHEAD));
		const from = songSeconds + (when - contextTime) * this.#rate;
		const voices = voicesFor(plan, when, from, this.#rate);
		// With a key change the kept stems (drums) leave the shared stretcher for their own route.
		const keyed = this.#key !== 0;
		const stretchers = neutral ? [] : keyed && this.#rate !== 1 ? [this.shared, this.keeper] : [this.shared];
		if (!neutral) this.#gate(!keyed, when);
		for (const stretcher of [this.shared, this.keeper]) {
			if (!stretcher) continue;
			const { fade, feed } = stretcher;
			if (!stretchers.includes(stretcher)) {
				// Not needed now: fade out what it was playing as the plain stems come in.
				fade.gain.cancelScheduledValues(when);
				fade.gain.setValueAtTime(1, when);
				fade.gain.linearRampToValueAtTime(0, when + RESTART_FADE);
				feed.set([{ output: when + RESTART_FADE, active: false }]);
				continue;
			}
			fade.gain.cancelScheduledValues(when);
			fade.gain.setValueAtTime(1, when);
			if (voices.length === 0) {
				feed.set([{ output: when, active: false }]);
				continue;
			}
			const changes: StretchChange[] = voices.map((voice, k) => {
				// Each later piece is jumped to in the middle of its crossfade, where songTimeAt jumps.
				const into = k === 0 ? 0 : voice.fadeIn / 2;
				return {
					output: voice.at + into,
					input: voice.offset + into * this.#rate,
					rate: this.#rate,
					semitones: stretcher.shifts ? this.#key : 0,
					active: true
				};
			});
			const last = voices[voices.length - 1];
			if (last.stop !== null) {
				if (last.fadeOut > 0) {
					fade.gain.setValueAtTime(1, last.stop - last.fadeOut);
					fade.gain.linearRampToValueAtTime(0, last.stop);
				}
				changes.push({ output: last.stop, active: false });
			}
			feed.set(changes);
		}
		if (neutral) {
			this.direct?.stop(when);
			this.whole.start(when, from, plan);
		} else if (keyed && this.#rate === 1) {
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

	/**
	 * Opens or closes the shared stretcher's drums for a start at `when`. Closing ends at `when`,
	 * before the shared stretcher takes the new key; opening starts there, as the drums' own route
	 * fades out.
	 */
	#gate(open: boolean, when: number): void {
		if (open === this.#gatesOpen) return;
		this.#gatesOpen = open;
		for (const gate of this.shared.gates) {
			gate.gain.cancelScheduledValues(when - RESTART_FADE);
			if (open) {
				gate.gain.setValueAtTime(0, when);
				gate.gain.linearRampToValueAtTime(1, when + RESTART_FADE);
			} else {
				gate.gain.setValueAtTime(1, when - RESTART_FADE);
				gate.gain.linearRampToValueAtTime(0, when);
			}
		}
	}

	/** Stops now, or fades out over RESTART_FADE from `when` (a pause, so it does not click). */
	stop(when?: number): void {
		this.direct?.stop(when);
		this.whole.stop(when);
		if (this.#playing) {
			for (const stretcher of [this.shared, this.keeper]) {
				if (!stretcher) continue;
				if (when === undefined) {
					stretcher.feed.set([{ active: false }]);
					continue;
				}
				stretcher.fade.gain.cancelScheduledValues(when);
				stretcher.fade.gain.setValueAtTime(1, when);
				stretcher.fade.gain.linearRampToValueAtTime(0, when + RESTART_FADE);
				stretcher.feed.set([{ output: when + RESTART_FADE, active: false }]);
			}
		}
		this.#playing = false;
	}

	/**
	 * Key change in semitones, heard about AHEAD seconds later. Drums never move: they leave the
	 * shared stretcher when the key moves, and come back when it returns to 0. The whole schedule
	 * (the pieces of a trim plan) is laid again from that point.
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
	 * A new tempo. Playing on from the same song point with the new rate: the parts may switch
	 * between played-as-is and stretched, so everything restarts together AHEAD seconds out.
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
		for (const stretcher of [this.shared, this.keeper]) {
			if (!stretcher) continue;
			stretcher.feed.set([]);
			stretcher.node.dropBuffers();
			stretcher.node.disconnect();
			stretcher.fade.disconnect();
			for (const gate of stretcher.gates) gate.disconnect();
		}
	}
}
