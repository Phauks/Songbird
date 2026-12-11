/**
 * Plays a song's stems on the stage, in sync with the room's clock, each through its own
 * volume so the host's mixer (lead and backing vocals, drums, bass, guitar, piano, other) works
 * live (Trevor, 2026-12-03: full control of every stem).
 *
 *   transport (one buffer source per stem) -> stem gain -> songLevel -> [speaker tone] -> [limiter] -> speakers
 *
 * songLevel also carries Lower music for speech (talk-over.ts). Speaker tone (two shelves) is in the
 * chain only while it is not flat, so at 0 it changes nothing.
 *
 * Every stem is decoded whole and started on the same AudioContext clock time, so they stay
 * sample-locked (https://developer.mozilla.org/docs/Web/API/AudioBufferSourceNode/start).
 * Pausing stops the sources; resuming starts new ones at the right offset (a buffer source can
 * only be started once, same page).
 *
 * Skipped intros and breaks (trim.ts PlayPlan): each kept piece gets its own sources, started
 * ahead on the same clock and joined to the next with an equal-power crossfade, so a cut lands
 * on time with no gap.
 *
 * Seams: the transport is a `StemTransport` (ports.ts). `PlainTransport` plays the stems as they
 * are; `SignalsmithTransport` (signalsmith-transport.ts) changes key and tempo, chosen by the room's
 * stage whenever the worklet loads, with plain playback as the fallback. `songLevel` is where per-song loudness
 * evening plugs in.
 */
import type { PlayPlan, SongAudio, StemTransport } from '#lib/core/ports.ts';
import { MAX_STAGE_DELAY, STAGE_DELAY_STEP, type MixSettings, type Playback } from '#lib/core/room/queue.ts';
import { STEMS } from '#lib/core/sound/mixer.ts';
import { masterShare } from '#lib/core/sound/master.ts';
import { levelGain } from '#lib/core/sound/levels.ts';
import { FLAT_TONE, SPEAKER_TONE_HZ, type SpeakerTone } from '#lib/core/sound/talk-over.ts';
import { playedTimeAt, songTimeAt } from '#lib/core/playback/trim.ts';
import { SignalsmithTransport, type StretchFactory } from './signalsmith-transport.ts';
import { curve, gainAt, RESTART_FADE, voicesFor, type Voice } from './voices.ts';

export { RESTART_FADE, voicesFor, type Voice };

/** How far playback may drift from the room's clock before it is started again, in seconds. */
export const MAX_DRIFT_SECONDS = 0.08;

/**
 * How long playback must stay off the room's clock before it is started again, in seconds: every
 * restart is heard as a small cut. Our own choice, two of the room's clock ticks (250 ms each).
 */
export const DRIFT_CONFIRM_SECONDS = 0.5;

/**
 * A transport with no key change: buffer sources per stem, one set per kept piece. It is also the
 * fallback when the stretcher cannot load, so it keeps a tempo the plain way, with `playbackRate`,
 * which moves the pitch along with the speed
 * (https://developer.mozilla.org/docs/Web/API/AudioBufferSourceNode/playbackRate). That keeps
 * lyrics and scoring in time with the room; the key and tempo report explains why it is not the
 * main engine.
 */
export class PlainTransport implements StemTransport {
	#sources: { source: AudioBufferSourceNode; gain: GainNode; voice: Voice }[] = [];
	#startedAt = 0;
	#offset = 0;
	#plan: PlayPlan | undefined;
	#playedAtStart = 0;
	#playing = false;
	#rate = 1;

	constructor(
		private readonly context: BaseAudioContext,
		private readonly buffers: ReadonlyMap<string, AudioBuffer>,
		private readonly outputs: ReadonlyMap<string, AudioNode>
	) {}

	start(contextTime: number, songSeconds: number, plan?: PlayPlan): void {
		// A countdown (negative song time) is a later start from the top.
		if (songSeconds < 0) [contextTime, songSeconds] = [contextTime - songSeconds / this.#rate, 0];
		// A time already past would start late with no offset change: move both forward together.
		const now = this.context.currentTime;
		const when = Math.max(contextTime, now);
		const restart = this.#release(when);
		const offset = Math.max(0, songSeconds + (when - contextTime) * this.#rate);
		const voices = voicesFor(plan, when, offset, this.#rate);
		// The old sources fade out as the new ones fade in at the same point, so a resync or a
		// new plan (a skip pressed) is not heard.
		if (restart && voices[0] && voices[0].fadeIn === 0) voices[0] = { ...voices[0], fadeIn: RESTART_FADE, smooth: true };
		for (const voice of voices)
			for (const [stem, buffer] of this.buffers) {
				if (voice.offset >= buffer.duration) continue;
				const gain = this.context.createGain();
				gain.connect(this.outputs.get(stem)!);
				this.#shape(gain, voice);
				const source = this.context.createBufferSource();
				source.buffer = buffer;
				if (this.#rate !== 1) source.playbackRate.value = this.#rate;
				source.connect(gain);
				source.start(voice.at, voice.offset);
				if (voice.stop !== null) source.stop(voice.stop);
				this.#sources.push({ source, gain, voice });
			}
		this.#startedAt = when;
		this.#offset = voices[0]?.offset ?? offset;
		this.#plan = plan;
		this.#playedAtStart = plan ? (playedTimeAt(plan, this.#offset) ?? 0) : 0;
		this.#playing = voices.length > 0;
	}

	#shape(gain: GainNode, voice: Voice): void {
		const param = gain.gain;
		param.setValueAtTime(voice.fadeIn > 0 ? 0 : 1, voice.at);
		if (voice.smooth) param.linearRampToValueAtTime(1, voice.at + voice.fadeIn);
		else if (voice.fadeIn > 0) param.setValueCurveAtTime(curve(true), voice.at, voice.fadeIn);
		if (voice.stop === null || voice.fadeOut <= 0) return;
		const from = voice.stop - voice.fadeOut;
		if (from >= voice.at + voice.fadeIn) param.setValueCurveAtTime(curve(false), from, voice.fadeOut);
		else param.linearRampToValueAtTime(0, voice.stop);
	}

	/**
	 * Fades out what is playing over a moment from `when`; true when something was playing. The
	 * fade is pinned to its level at `when` first: a ramp runs from the event before it
	 * (https://webaudio.github.io/web-audio-api/#dom-audioparam-linearramptovalueattime), and
	 * `cancelAndHoldAtTime` adds no event when nothing was planned after `when`, so with `when`
	 * ahead (a key change is heard 0.2 s later) the old sources faded from the moment of the change
	 * and the drums dropped out until the new ones began (heard as a warble on each key change,
	 * thread "Fix key and tempo changes sounding bad", 2026-12-06).
	 */
	#release(when: number): boolean {
		const had = this.#sources.length > 0;
		const end = when + RESTART_FADE;
		for (const { source, gain, voice } of this.#sources) {
			const param = gain.gain as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
			if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(when);
			else param.cancelScheduledValues(when);
			try {
				param.setValueAtTime(gainAt(voice, when), when);
			} catch {
				// Inside a fade curve, which cancelAndHoldAtTime has already ended at `when`.
			}
			param.linearRampToValueAtTime(0, end);
			try {
				source.stop(end);
			} catch {
				// Already stopped.
			}
			source.onended = () => {
				source.disconnect();
				gain.disconnect();
			};
		}
		this.#sources = [];
		return had;
	}

	/** Stops now, or fades out from `when` (so another transport can take over with no gap). */
	stop(when?: number): void {
		if (when !== undefined) {
			this.#release(when);
			this.#playing = false;
			return;
		}
		for (const { source, gain } of this.#sources) {
			try {
				source.stop();
			} catch {
				// Already stopped.
			}
			source.disconnect();
			gain.disconnect();
		}
		this.#sources = [];
		this.#playing = false;
	}

	setKey(): boolean {
		return false;
	}

	/** Speed and pitch together (see the class note); carries on from the same song point. */
	setRate(rate: number): boolean {
		if (rate === this.#rate) return true;
		const at = this.songTime();
		this.#rate = rate;
		if (at !== null) this.start(this.context.currentTime, at, this.#plan);
		return true;
	}

	/** Seconds into the original song; negative during a scheduled start's lead-in. */
	songTime(): number | null {
		if (!this.#playing) return null;
		const played = (this.context.currentTime - this.#startedAt) * this.#rate;
		if (!this.#plan || played < 0) return this.#offset + played;
		return songTimeAt(this.#plan, this.#playedAtStart + played);
	}
}

/**
 * Where the stage is in the song, from the room: playing from a time at a tempo (`rate` song
 * seconds per second, key-tempo.ts) with any skipped parts, or stopped at a point.
 */
export type Position = { playing: true; startedAt: number; rate: number; plan?: PlayPlan } | { playing: false };

export function positionOf(playback: Playback | null): Position {
	if (!playback || playback.pausedAt !== null || playback.held) return { playing: false };
	const rate = playback.rate ?? 1;
	return playback.plan
		? { playing: true, startedAt: playback.startedAt, rate, plan: playback.plan }
		: { playing: true, startedAt: playback.startedAt, rate };
}

/** Whether two plans are the same cuts (room state arrives as new objects each time). */
function samePlan(a: PlayPlan | undefined, b: PlayPlan | undefined): boolean {
	return a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));
}

/**
 * Where the transport should start, on the audio clock, for a song that started (or will start)
 * at `startedAt` on the server's clock and runs at `rate`. `songSeconds` is seconds played (before
 * any trim plan). Pure, so it is tested without Web Audio.
 */
export function schedule(startedAt: number, serverNow: number, contextNow: number, lead = 0.05, rate = 1) {
	const untilStart = (startedAt - serverNow) / 1000;
	if (untilStart >= lead) return { contextTime: contextNow + untilStart, songSeconds: 0 };
	return { contextTime: contextNow + lead, songSeconds: (lead - untilStart) * rate };
}

/** The most heard delay believed, in seconds; a larger report is a glitch (our own bound, kept by the room too). */
export const MAX_HEARD_DELAY = MAX_STAGE_DELAY;

/**
 * Seconds from a sample's audio clock time to when it comes out of the speakers: the context's
 * own processing (`baseLatency`) plus the device's (`outputLatency`, for example Bluetooth
 * speakers; https://developer.mozilla.org/docs/Web/API/AudioContext/outputLatency and
 * https://developer.mozilla.org/docs/Web/API/AudioContext/baseLatency). The audio is scheduled on
 * the room's clock, so the lyrics and the notes lane are drawn this much later to match what is
 * heard (https://web.dev/articles/audio-output-latency). A browser without the values gives 0.
 */
export function heardDelaySeconds(base: number | undefined, output: number | undefined): number {
	const total = (Number.isFinite(base) ? base! : 0) + (Number.isFinite(output) ? output! : 0);
	return Math.max(0, Math.min(MAX_HEARD_DELAY, total));
}

/**
 * `outputLatency` is an instantaneous estimate that moves from moment to moment (MDN, above), so
 * it is eased toward each new reading; a tenth a frame settles in about half a second at 60
 * frames a second (our own choice, so the words do not jitter).
 */
export function easeHeardDelay(previous: number | null, reading: number, share = 0.1): number {
	return previous === null ? reading : previous + (reading - previous) * share;
}

export class StemPlayer {
	readonly context: AudioContext;
	/** Per-song level, after the stem faders: for evening out loudness between songs. */
	readonly songLevel: GainNode;
	#gains = new Map<string, GainNode>();
	#transport: StemTransport | null = null;
	#songKey: string | null = null;
	#position: Position = { playing: false };
	#loading: AbortController | null = null;
	#mix: Partial<MixSettings> = {};
	/**
	 * Always last before the speakers: even volume brings quiet songs all the way up, and shifted audio
	 * peaked up to 4 dB higher in our tests. Settings from the "Even out volume" thread: threshold
	 * -1 dB, ratio 20, attack 1 ms, release 100 ms.
	 */
	readonly #limiter: DynamicsCompressorNode;
	/** Even volume's gain and Lower music for speech's gain; songLevel plays both together. */
	#level = 1;
	#duck = 1;
	#tone: SpeakerTone = FLAT_TONE;
	#shelves: { bass: BiquadFilterNode; treble: BiquadFilterNode } | null = null;
	/** The nodes after songLevel now, so a change knows what to undo. */
	#chain: AudioNode[] = [];
	#buffers: ReadonlyMap<string, AudioBuffer> | null = null;
	#key = 0;
	#rate = 1;
	/** Counts transport builds, so a slow one that is no longer wanted is dropped. */
	#build = 0;
	#fallback: string | null = null;
	#heard: number | null = null;
	/** Seconds this Soundstage holds its sound back to be heard with slower ones (queue.ts stageHoldBack). */
	#holdBack = 0;
	/** Audio time when playback was first seen off the room's clock, or null. */
	#driftSince: number | null = null;

	/**
	 * `serverNow` gives the room's clock in milliseconds (RoomConnection.serverNow).
	 * `stretcher` replaces the Signalsmith worklet loader, for tests.
	 */
	constructor(
		private readonly serverNow: () => number,
		context = new AudioContext({ latencyHint: 'playback' }),
		private readonly stretcher?: StretchFactory
	) {
		this.context = context;
		this.songLevel = context.createGain();
		const limiter = context.createDynamicsCompressor();
		limiter.threshold.value = -1;
		limiter.knee.value = 0;
		limiter.ratio.value = 20;
		limiter.attack.value = 0.001;
		limiter.release.value = 0.1;
		this.#limiter = limiter;
		this.#wire();
	}

	/**
	 * Per-song level as a gain (1 = unchanged), for even volume (sound.ts songLevel). Glides over
	 * about 50 ms so a change mid-song does not click.
	 */
	setSongLevel(gain: number): void {
		this.#level = Number.isFinite(gain) ? Math.max(0, Math.min(8, gain)) : 1;
		this.songLevel.gain.setTargetAtTime(this.#level * this.#duck, this.context.currentTime, 0.05);
	}

	/**
	 * Lower music for speech: the song's gain while someone talks (talk-over.ts duckGain, 1 = not
	 * lowered). Goes down in about a tenth of a second and comes back up over about a second, so the
	 * music does not jump back between words. Our own timings.
	 */
	setDuck(gain: number): void {
		const safe = Number.isFinite(gain) ? Math.max(0, Math.min(1, gain)) : 1;
		if (safe === this.#duck) return;
		const down = safe < this.#duck;
		this.#duck = safe;
		this.songLevel.gain.setTargetAtTime(this.#level * safe, this.context.currentTime, down ? 0.03 : 0.3);
	}

	/** Speaker tone: Bass and Treble shelves after the song level (talk-over.ts); flat takes them out. */
	setTone(tone: SpeakerTone): void {
		const flat = (t: SpeakerTone) => t.bass === 0 && t.treble === 0;
		const wasFlat = flat(this.#tone);
		this.#tone = { bass: tone.bass, treble: tone.treble };
		if (!flat(this.#tone)) {
			if (!this.#shelves) {
				const bass = this.context.createBiquadFilter();
				bass.type = 'lowshelf';
				bass.frequency.value = SPEAKER_TONE_HZ.bass;
				const treble = this.context.createBiquadFilter();
				treble.type = 'highshelf';
				treble.frequency.value = SPEAKER_TONE_HZ.treble;
				this.#shelves = { bass, treble };
			}
			this.#shelves.bass.gain.setTargetAtTime(this.#tone.bass, this.context.currentTime, 0.05);
			this.#shelves.treble.gain.setTargetAtTime(this.#tone.treble, this.context.currentTime, 0.05);
		}
		if (wasFlat !== flat(this.#tone)) this.#wire();
	}

	/** Joins songLevel, the tone shelves (when not flat) and the limiter to the speakers. */
	#wire(): void {
		this.songLevel.disconnect();
		for (const node of this.#chain) node.disconnect();
		const tone = this.#shelves && (this.#tone.bass !== 0 || this.#tone.treble !== 0) ? [this.#shelves.bass, this.#shelves.treble] : [];
		this.#chain = [...tone, this.#limiter];
		let last: AudioNode = this.songLevel;
		for (const node of this.#chain) {
			last.connect(node);
			last = node;
		}
		last.connect(this.context.destination);
	}

	/** The browser may keep sound off until someone clicks; true while it does. */
	get blocked(): boolean {
		return this.context.state === 'suspended';
	}

	resume(): Promise<void> {
		return this.context.resume();
	}

	/** The key of the song loaded or loading (its stem URLs), or null. */
	get loaded(): string | null {
		return this.#transport ? this.#songKey : null;
	}

	/** Downloads and decodes a song's stems, replacing the current song. */
	async load(audio: SongAudio): Promise<void> {
		const key = JSON.stringify(audio.stems);
		if (key === this.#songKey) return;
		this.unload();
		this.#songKey = key;
		const abort = new AbortController();
		this.#loading = abort;
		const entries = await Promise.all(
			Object.entries(audio.stems).map(async ([stem, url]) => {
				const response = await fetch(url, { signal: abort.signal });
				if (!response.ok) throw new Error(`stem ${stem}: HTTP ${response.status}`);
				return [stem, await this.context.decodeAudioData(await response.arrayBuffer())] as const;
			})
		);
		if (abort.signal.aborted || this.#songKey !== key) return;
		const buffers = new Map(entries);
		for (const stem of buffers.keys()) {
			const gain = this.context.createGain();
			gain.connect(this.songLevel);
			this.#gains.set(stem, gain);
		}
		this.#buffers = buffers;
		this.setMix(this.#mix);
		this.#loading = null;
		await this.#rebuild();
	}

	/** Stops and lets go of the current song's audio. */
	unload(): void {
		this.#loading?.abort();
		this.#loading = null;
		this.#build++;
		this.#transport?.stop();
		this.#transport?.dispose?.();
		this.#transport = null;
		this.#buffers = null;
		for (const gain of this.#gains.values()) gain.disconnect();
		this.#gains.clear();
		this.#songKey = null;
	}

	/** The room's key in semitones (MixSettings.key), a live change. The tempo comes with the playback (positionOf). */
	setKey(key: number): void {
		this.#key = key;
		this.#transport?.setKey(key);
	}

	/** Which transport is playing: 'plain' or 'live'. */
	get engine(): string {
		return this.#transport instanceof SignalsmithTransport ? 'live' : 'plain';
	}

	/** Why key and tempo fell back to plain playback (the worklet would not load), or null. */
	get fallback(): string | null {
		return this.#fallback;
	}

	/** Builds the transport, then swaps it in and picks up where the room is. */
	async #rebuild(): Promise<void> {
		const buffers = this.#buffers;
		if (!buffers) return;
		const build = ++this.#build;
		const transport = await this.#makeTransport(buffers);
		if (build !== this.#build) {
			transport.dispose?.();
			return;
		}
		this.#transport?.stop();
		this.#transport?.dispose?.();
		this.#transport = transport;
		transport.setKey(this.#key);
		transport.setRate(this.#rate);
		const position = this.#position;
		this.#position = { playing: false };
		this.follow(position);
	}

	async #makeTransport(buffers: ReadonlyMap<string, AudioBuffer>): Promise<StemTransport> {
		try {
			const plain = (kept: ReadonlyMap<string, AudioBuffer>) => new PlainTransport(this.context, kept, this.#gains);
			const transport = await SignalsmithTransport.create(this.context, buffers, this.#gains, plain, this.stretcher);
			this.#fallback = null;
			return transport;
		} catch (error) {
			this.#fallback = error instanceof Error ? error.message : String(error);
		}
		return new PlainTransport(this.context, buffers, this.#gains);
	}

	/** Mixer levels (0 to MAX_LEVEL, 100 as recorded) to stem volumes; the limiter catches a louder sum. Changes glide over about 20 ms, so no clicks. */
	setMix(mix: Partial<MixSettings>): void {
		this.#mix = mix;
		const now = this.context.currentTime;
		// The master volume turns every part down together (mixer.ts masterShare).
		const master = masterShare(mix);
		for (const [stem, gain] of this.#gains) {
			const set = (STEMS as readonly string[]).includes(stem) ? ((mix[stem as keyof MixSettings] as number | undefined) ?? 100) : 100;
			const level = mix.muted?.includes(stem) ? 0 : set;
			gain.gain.setTargetAtTime(levelGain(level) * master, now, 0.02);
		}
	}

	/**
	 * Follows the room: starts, stops or moves playback to match. Cheap to call often; it restarts
	 * only on a change or real drift.
	 */
	follow(position: Position): void {
		const transport = this.#transport;
		const was = this.#position;
		this.#position = position;
		if (!transport) return;
		if (!position.playing) {
			// A short fade, so a pause does not click.
			if (was.playing || transport.songTime() !== null) transport.stop(this.context.currentTime);
			this.#driftSince = null;
			return;
		}
		// A tempo change moves the room's startedAt too (key-tempo.ts changeRate), but the song point
		// stays: the transport carries on at the new rate, and the drift check below finds it in place.
		if (position.rate !== this.#rate) {
			this.#rate = position.rate;
			transport.setRate(position.rate);
		}
		const serverNow = this.serverNow() - this.#holdBack * 1000;
		// A new plan (a skip pressed) always restarts; otherwise only real drift does.
		if (was.playing && samePlan(position.plan, was.plan)) {
			const at = transport.songTime();
			const played = ((serverNow - position.startedAt) / 1000) * position.rate;
			const expected = position.plan && played >= 0 ? songTimeAt(position.plan, played) : played;
			if (at !== null && Math.abs(at - expected) <= MAX_DRIFT_SECONDS) {
				this.#driftSince = null;
				return;
			}
			// Only drift that lasts: one odd reading of the clocks is not worth a cut in the song.
			const now = this.context.currentTime;
			this.#driftSince ??= now;
			if (now - this.#driftSince < DRIFT_CONFIRM_SECONDS) return;
		}
		this.#driftSince = null;
		const want = schedule(position.startedAt, serverNow, this.context.currentTime, 0.05, position.rate);
		// schedule() counts seconds played; the transport takes original song time.
		const songSeconds = position.plan ? songTimeAt(position.plan, want.songSeconds) : want.songSeconds;
		transport.start(want.contextTime, songSeconds, position.plan);
	}

	/**
	 * Seconds between the room's clock and the speakers (heardDelaySeconds), eased. Read once a
	 * frame by the stage, which draws the song this much later.
	 */
	heardDelay(): number {
		const context = this.context as AudioContext & { outputLatency?: number; baseLatency?: number };
		this.#heard = easeHeardDelay(this.#heard, heardDelaySeconds(context.baseLatency, context.outputLatency));
		return this.#heard + this.#holdBack;
	}

	/** Seconds the sound is held back now (`holdBack`), for the delay check's beeps. */
	get heldBack(): number {
		return this.#holdBack;
	}

	/**
	 * Plays this many seconds after the room's clock as well, so several Soundstages are heard
	 * together (queue.ts stageHoldBack). A change of less than STAGE_DELAY_STEP is let go; a
	 * larger one moves the song at once, with the usual crossfade.
	 */
	holdBack(seconds: number): void {
		if (Math.abs(seconds - this.#holdBack) < STAGE_DELAY_STEP) return;
		this.#holdBack = seconds;
		const position = this.#position;
		this.#position = { playing: false };
		this.follow(position);
	}

	/**
	 * Seconds between the room's clock and the speakers as the browser reports them now, not eased:
	 * what the stage tells the room (RoomState.stageDelay), which keeps it only when it moved.
	 */
	outputDelay(): number {
		const context = this.context as AudioContext & { outputLatency?: number; baseLatency?: number };
		return heardDelaySeconds(context.baseLatency, context.outputLatency);
	}

	/** Seconds into the song as heard, for lyrics, the notes lane and scoring; null when silent. */
	songTime(): number | null {
		return this.#transport?.songTime() ?? null;
	}

	/** Stops and lets go of the audio; the AudioContext stays, since the stage shares it. */
	close(): void {
		this.unload();
		this.songLevel.disconnect();
		for (const node of this.#chain) node.disconnect();
		this.#chain = [];
	}
}
