/**
 * Key and tempo change on the stage with Signalsmith Stretch (MIT, signalsmith-stretch 1.3.2): the
 * `live` transport of key-tempo.ts. The stretchers run inside the song engine's one AudioWorklet
 * (song-engine.worklet.ts) and read the same decoded window as the stems played as they are, so a
 * song is held once and a key or tempo change needs no copy of it.
 *
 *   every part -> one shared stretcher (key + tempo) -> fade -> each stem's output
 *   drums      -> with a key change, their sound from the shared stretcher is faded out
 *                 (its gate) and they play as they are at 1.00x, or on a stretcher of their own
 *                 at 0 semitones at other tempos (drums are never pitch-shifted, key-tempo.ts
 *                 stemRoute). With only the tempo changed they stay in the shared stretcher.
 *
 * One shared stretcher, not one per part: the stretcher locks each frequency's phase across its
 * channels to the loudest one (signalsmith-stretch.h, processSpectrum), and separated parts share
 * some of each other's sound, so stretched together they stay in step. Stretched one by one they
 * came out 0.3 to 0.9 dB further from the original's spectrum (our own measurement on two songs
 * split into six parts, thread "Fix key and tempo changes sounding bad", 2026-12-05).
 *
 * At the song's own key and tempo (0 semitones, 1.00x) every stem is played as it is, with the
 * stretchers resting. The stretcher is a phase vocoder: even at 1.00x it keeps each part's spectrum
 * but rebuilds its phases, so its output no longer lines up sample for sample with the drums
 * played as they are, and the parts stop adding back up to the recording. Measured 2026-12-05 in
 * Chromium on a song clip: same level in every octave band (within 0.1 dB), but only 0.13
 * correlation with the input waveform (thread "Fix songs sounding wrong after prep").
 *
 * The stem faders sit after the engine (stem-player.ts), so they stay instant; only a key or tempo
 * change waits for the stretcher's latency (about 150 ms), so every change is scheduled AHEAD
 * seconds out and the engine lines it up with the plain stems started at the same audio time.
 *
 * Skipped intros and breaks (trim.ts PlayPlan): the stretchers jump to each kept piece in the
 * middle of its crossfade, and fade out a faded ending; the plain stems use the crossfades.
 *
 * Research behind the choice: "Key and tempo change for Songbird",
 * https://claude.ai/artifact/TNQfcbpWuY5gLC7eZSamHv
 */
import type { PlayPlan, StemTransport } from '#lib/core/ports.ts';
import { stemRoute } from '#lib/core/playback/key-tempo.ts';
import { playedTimeAt, songTimeAt } from '#lib/core/playback/trim.ts';
import type { StretchChange } from '#lib/core/playback/stretch-timeline.ts';
import { RESTART_FADE, voicesFor, type Voice } from '#lib/core/playback/voices.ts';
import { wantedRanges, type EngineFollower, type StretcherHandle } from './song-engine.ts';
import type { StretcherSpec } from './song-engine.worklet.ts';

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

/** Plays stems as they are; `stop(when)` fades out from that time so a stretcher can take over. */
export interface DirectTransport extends StemTransport {
	/** `joining` fades it in, as it takes over from a stretcher that fades out from the same moment. */
	start(contextTime: number, songSeconds: number, plan?: PlayPlan, joining?: boolean): void;
	stop(when?: number): void;
}

/** The stems kept in key: they leave the shared stretcher when the key moves. Pure, for tests. */
export function keptStems(stems: readonly string[]): string[] {
	return stems.filter((stem) => stemRoute(stem, 1, 1) === 'direct');
}

/** The engine's stretchers for a song's stems: the shared one, and one for the stems kept in key. Pure, for tests. */
export function stretcherSpecs(stems: readonly string[]): StretcherSpec[] {
	const kept = keptStems(stems);
	const shared = { name: 'shared', stems: [...stems], gated: kept, config: { ...LIVE_CONFIG } };
	return kept.length ? [shared, { name: 'keeper', stems: kept, gated: [], config: { ...LIVE_CONFIG } }] : [shared];
}

/** What the transport needs of the song engine (song-engine.ts); tests pass a fake. */
export interface StretchEngine {
	readonly context: BaseAudioContext;
	readonly stems: string[];
	readonly length: number;
	readonly stretchFailure: string | null;
	onStretchFailure: (() => void) | null;
	follower: EngineFollower | null;
	stretcher(name: string): StretcherHandle;
}

interface Stretcher extends StretcherHandle {
	/** The shared one gets the key; the drum one stays at 0 semitones. */
	shifts: boolean;
}

export class SignalsmithTransport implements StemTransport {
	#playing = false;
	#startedAt = 0;
	#offset = 0;
	#plan: PlayPlan | undefined;
	#playedAtStart = 0;
	#voices: Voice[] = [];
	/** Song seconds where the last play stopped, for what to keep decoded while paused. */
	#stoppedAt: number | null = 0;
	#key = 0;
	#rate = 1;
	/** The stretchers playing since the last start, each with the audio time it is at full level from. */
	#active = new Map<Stretcher, number>();
	/** Whether the shared stretcher's drums are heard (its gate open), as last scheduled. */
	#gateOpen = true;

	private constructor(
		private readonly engine: StretchEngine,
		/** The stems kept in key, played as they are while the key is changed at 1.00x. */
		private readonly direct: DirectTransport | null,
		/** Every stem played as it is, for the song's own key and tempo. */
		private readonly whole: DirectTransport,
		/** Every stem, at the room's key and tempo. */
		private readonly shared: Stretcher,
		/** The stems kept in key, at 0 semitones, while the key is changed at another tempo. */
		private readonly keeper: Stretcher | null
	) {
		engine.follower = { ranges: () => this.#wanted(), songTime: () => (this.#neutral ? null : this.songTime()) };
		// The stretchers load the first time one plays; if they cannot, play on as the song is.
		engine.onStretchFailure = () => {
			if (!this.#playing) return;
			const when = this.#now;
			this.start(when, this.#songAt(when), this.#plan);
		};
	}

	/** Played as it is: at the song's own key and tempo, or when the stretchers would not load. */
	get #neutral(): boolean {
		return (this.#key === 0 && this.#rate === 1) || this.engine.stretchFailure !== null;
	}

	/** Why key and tempo are off (the stretchers would not load), or null. */
	get failure(): string | null {
		return this.engine.stretchFailure;
	}

	/** Context time now. */
	get #now(): number {
		return this.engine.context.currentTime;
	}

	/**
	 * Takes the engine's stretchers (they load in the engine when one is first asked to play). `makeDirect` plays stems as they are: the ones kept in key, and all of them at the
	 * song's own key and tempo.
	 */
	static create(engine: StretchEngine, makeDirect: (stems: string[]) => DirectTransport): SignalsmithTransport {
		const stems = engine.stems;
		const kept = keptStems(stems);
		const shared = { ...engine.stretcher('shared'), shifts: true };
		const keeper = kept.length ? { ...engine.stretcher('keeper'), shifts: false } : null;
		const direct = kept.length ? makeDirect(kept) : null;
		return new SignalsmithTransport(engine, direct, makeDirect(stems), shared, keeper);
	}

	get key(): number {
		return this.#key;
	}

	get rate(): number {
		return this.#rate;
	}

	/**
	 * Plays from `songSeconds` at `contextTime` (or AHEAD from now, if sooner, when a stretcher
	 * plays). While playing, the old sound carries on until the new start, so a resync or tempo
	 * change has no gap.
	 */
	start(contextTime: number, songSeconds: number, plan?: PlayPlan): void {
		// A countdown (negative song time) is a later start from the top.
		if (songSeconds < 0) [contextTime, songSeconds] = [contextTime - songSeconds / this.#rate, 0];
		const neutral = this.#neutral;
		// At the song's own key and tempo the plain stems start at once; a stretcher needs AHEAD.
		const when = Math.max(contextTime, this.#now + (neutral ? 0 : AHEAD));
		const from = songSeconds + (when - contextTime) * this.#rate;
		const voices = voicesFor(plan, when, from, this.#rate);
		// With a key change the kept stems (drums) leave the shared stretcher for their own route.
		const keyed = this.#key !== 0;
		const stretchers = neutral ? [] : keyed && this.#rate !== 1 ? [this.shared, this.keeper] : [this.shared];
		if (!neutral) this.#gate(!keyed, when);
		// What comes in while the song plays fades in as what it replaces fades out: both at full
		// level for that moment was heard as a knock, up to 6 dB louder.
		const joining = this.#playing;
		const active = new Map<Stretcher, number>();
		for (const stretcher of [this.shared, this.keeper]) {
			if (!stretcher) continue;
			const { fade } = stretcher;
			if (!stretchers.includes(stretcher)) {
				// Not needed now: fade out what it was playing as the plain stems come in.
				fade.cancelScheduledValues(when);
				fade.setValueAtTime(1, when);
				fade.linearRampToValueAtTime(0, when + RESTART_FADE);
				stretcher.schedule([{ output: when + RESTART_FADE, active: false }]);
				continue;
			}
			const last = voices.at(-1);
			// Started again inside a faded ending, it carries on at that fade's level.
			const ending = last && last.stop !== null && last.fadeOut > 0 ? { from: last.stop - last.fadeOut, to: last.stop, seconds: last.fadeOut } : null;
			const levelAt = (t: number) => (ending && t > ending.from ? Math.max(0, (ending.to - t) / ending.seconds) : 1);
			fade.cancelScheduledValues(when);
			// One still fading in (key and tempo changed together) starts its fade again.
			const full = this.#active.get(stretcher) ?? (joining ? Infinity : when);
			active.set(stretcher, full > when ? when + RESTART_FADE : when);
			if (full > when) {
				fade.setValueAtTime(0, when);
				fade.linearRampToValueAtTime(levelAt(when + RESTART_FADE), when + RESTART_FADE);
			} else fade.setValueAtTime(levelAt(when), when);
			if (!last) {
				stretcher.schedule([{ output: when, active: false }]);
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
			if (last.stop !== null) {
				if (ending) {
					if (ending.from > when + RESTART_FADE) fade.setValueAtTime(1, ending.from);
					fade.linearRampToValueAtTime(0, ending.to);
				}
				changes.push({ output: last.stop, active: false });
			}
			stretcher.schedule(changes);
		}
		if (neutral) {
			this.direct?.stop(when);
			this.whole.start(when, from, plan, joining);
		} else if (keyed && this.#rate === 1) {
			this.whole.stop(when);
			this.direct?.start(when, from, plan, joining);
		} else {
			this.whole.stop(when);
			this.direct?.stop(when);
		}
		this.#startedAt = when;
		this.#offset = voices[0]?.offset ?? from;
		this.#plan = plan;
		this.#playedAtStart = plan ? (playedTimeAt(plan, this.#offset) ?? 0) : 0;
		this.#voices = neutral ? [] : voices;
		this.#active = active;
		this.#playing = voices.length > 0;
		this.#stoppedAt = null;
	}

	/**
	 * Opens or closes the shared stretcher's drums for a start at `when`. Closing ends at `when`,
	 * before the shared stretcher takes the new key; opening starts there, as the drums' own route
	 * fades out.
	 */
	#gate(open: boolean, when: number): void {
		if (open === this.#gateOpen) return;
		this.#gateOpen = open;
		const gate = this.shared.gate;
		gate.cancelScheduledValues(when - RESTART_FADE);
		if (open) {
			gate.setValueAtTime(0, when);
			gate.linearRampToValueAtTime(1, when + RESTART_FADE);
		} else {
			gate.setValueAtTime(1, when - RESTART_FADE);
			gate.linearRampToValueAtTime(0, when);
		}
	}

	/** Stops now, or fades out over RESTART_FADE from `when` (a pause, so it does not click). */
	stop(when?: number): void {
		if (this.#playing) this.#stoppedAt = this.#songAt(when ?? this.#now);
		this.direct?.stop(when);
		this.whole.stop(when);
		if (this.#playing) {
			for (const stretcher of [this.shared, this.keeper]) {
				if (!stretcher) continue;
				if (when === undefined) {
					stretcher.schedule([{ active: false }]);
					continue;
				}
				stretcher.fade.cancelScheduledValues(when);
				stretcher.fade.setValueAtTime(1, when);
				stretcher.fade.linearRampToValueAtTime(0, when + RESTART_FADE);
				stretcher.schedule([{ output: when + RESTART_FADE, active: false }]);
			}
		}
		this.#voices = [];
		this.#active = new Map();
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
			const when = this.#now + AHEAD;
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
		const when = this.#now + AHEAD;
		const at = this.#songAt(when);
		this.#rate = rate;
		this.start(when, at, this.#plan);
		return true;
	}

	songTime(): number | null {
		return this.#playing ? this.#songAt(this.#now) : null;
	}

	/** Original song time at audio time `time`, from the last start. */
	#songAt(time: number): number {
		const played = (time - this.#startedAt) * this.#rate;
		if (!this.#plan || played < 0) return this.#offset + played;
		return songTimeAt(this.#plan, this.#playedAtStart + played);
	}

	/** What the stretchers will read: the song ahead while they play, or around where it stopped. */
	#wanted(): [number, number][] {
		const { context } = this.engine;
		if (!this.#playing) return this.#neutral ? [] : wantedRanges([], 0, this.#stoppedAt, this.engine.length, context.sampleRate);
		return wantedRanges(this.#voices, context.currentTime, null, this.engine.length, context.sampleRate, this.#rate);
	}

	/** Lets go of the engine. */
	dispose(): void {
		this.stop();
		this.engine.follower = null;
		this.engine.onStretchFailure = null;
		this.direct?.dispose?.();
		this.whole.dispose?.();
	}
}
