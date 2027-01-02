/**
 * Plays a song's stems on the stage, in sync with the room's clock, each through its own
 * volume so the host's mixer (lead and backing vocals, drums, bass, guitar, piano, other) works
 * live (Trevor, 2026-12-03: full control of every stem).
 *
 *   song engine (one AudioWorklet output per stem) -> stem gain -> songLevel -> [speaker tone] -> [limiter] -> speakers
 *
 * songLevel also carries Lower music for speech (talk-over.ts). Speaker tone (two shelves) joins the
 * chain the first time it is not flat and then stays: back at 0 dB the shelves pass the sound on as
 * it is, and taking them out mid-song could be heard.
 *
 * Every stem plays from one AudioWorklet, the song engine (song-engine.ts), on the AudioContext
 * clock, so they stay sample-locked. The engine holds only the part of the song about to play,
 * decoded a few seconds at a time (stem-decoder.ts), and runs the key and tempo stretchers on that
 * same part: a 4:24 song took about 260 MB in Chromium instead of 1.74 GB decoded whole twice (our
 * own test, thread "Fix slow, choppy playback on phone", 2026-12-11).
 *
 * Skipped intros and breaks (trim.ts PlayPlan): each kept piece gets its own voice, started on the
 * same clock and joined to the next with an equal-power crossfade, so a cut lands on time with no
 * gap.
 *
 * Seams: the transport is a `StemTransport` (ports.ts). `SignalsmithTransport`
 * (signalsmith-transport.ts) plays the stems as they are at the song's own key and tempo and through
 * the stretchers otherwise; if the stretchers do not load, the engine plays the song as it is.
 * `songLevel` is where per-song loudness evening plugs in.
 */
import type { PlayPlan, SongAudio, StemTransport } from '#lib/core/ports.ts';
import { MAX_STAGE_DELAY, STAGE_DELAY_STEP, type MixSettings, type Playback } from '#lib/core/room/queue.ts';
import { STEMS } from '#lib/core/sound/mixer.ts';
import { masterShare } from '#lib/core/sound/master.ts';
import { levelGain } from '#lib/core/sound/levels.ts';
import { FLAT_TONE, SPEAKER_TONE_HZ, type SpeakerTone } from '#lib/core/sound/talk-over.ts';
import { songTimeAt } from '#lib/core/playback/trim.ts';
import { SignalsmithTransport, stretcherSpecs, type StretchEngine } from './signalsmith-transport.ts';
import { isOggOpus, OPUS_RATE } from '#lib/core/playback/ogg-opus.ts';
import { canStream, OpusSource, WholeSource, type ChunkSource } from './stem-decoder.ts';
import { SongEngine } from './song-engine.ts';
import type { StretcherSpec } from './song-engine.worklet.ts';
import { RESTART_FADE, voicesFor, type Voice } from '#lib/core/playback/voices.ts';

export { RESTART_FADE, voicesFor, type Voice };

/** How far playback may drift from the room's clock before it is started again, in seconds. */
export const MAX_DRIFT_SECONDS = 0.08;

/**
 * How long playback must stay off the room's clock before it is started again, in seconds: every
 * restart is heard as a small cut. Our own choice, two of the room's clock ticks (250 ms each).
 */
export const DRIFT_CONFIRM_SECONDS = 0.5;

/** Makes the song engine (song-engine.ts SongEngine.create); tests pass a fake. */
export type EngineFactory = (
	context: BaseAudioContext,
	source: ChunkSource,
	outputs: ReadonlyMap<string, AudioNode>,
	stretchers: StretcherSpec[],
	onTrouble?: (message: string) => void
) => Promise<Pick<SongEngine, 'voices'> & StretchEngine>;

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
	/** After the limiter, for takePeak. */
	readonly #meter: AnalyserNode;
	readonly #peakData: Float32Array<ArrayBuffer>;
	#peak = 0;
	/** Even volume's gain and Lower music for speech's gain; songLevel plays both together. */
	#level = 1;
	#duck = 1;
	#tone: SpeakerTone = FLAT_TONE;
	#shelves: { bass: BiquadFilterNode; treble: BiquadFilterNode } | null = null;
	/** The nodes after songLevel now, so a change knows what to undo. */
	#chain: AudioNode[] = [];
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
	 * The context runs at Opus's 48 kHz, so decoded stems need no resampling. `makeEngine` makes the
	 * song engine; tests pass a fake.
	 */
	constructor(
		private readonly serverNow: () => number,
		context = new AudioContext({ latencyHint: 'playback', sampleRate: OPUS_RATE }),
		private readonly makeEngine: EngineFactory = SongEngine.create,
		/** Decodes Opus stems a piece at a time where the browser can (stem-decoder.ts); off decodes them whole. */
		private readonly streaming = true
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
		this.#meter = context.createAnalyser();
		this.#meter.fftSize = 2048;
		this.#peakData = new Float32Array(this.#meter.fftSize);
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

	/** Speaker tone: Bass and Treble shelves after the song level (talk-over.ts), added the first time it is not flat. */
	setTone(tone: SpeakerTone): void {
		const flat = (t: SpeakerTone) => t.bass === 0 && t.treble === 0;
		if (tone.bass === this.#tone.bass && tone.treble === this.#tone.treble) return;
		this.#tone = { bass: tone.bass, treble: tone.treble };
		if (!this.#shelves && flat(this.#tone)) return;
		const added = !this.#shelves;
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
		if (added) this.#wire();
	}

	/** Joins songLevel, the tone shelves (once used) and the limiter to the speakers. */
	#wire(): void {
		this.songLevel.disconnect();
		for (const node of this.#chain) node.disconnect();
		const tone = this.#shelves ? [this.#shelves.bass, this.#shelves.treble] : [];
		this.#chain = [...tone, this.#limiter];
		let last: AudioNode = this.songLevel;
		for (const node of this.#chain) {
			last.connect(node);
			last = node;
		}
		last.connect(this.context.destination);
		this.#limiter.connect(this.#meter);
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

	/**
	 * Downloads and decodes a song's stems, replacing the current song. A load that fails forgets
	 * the song, so the next call tries again; one cancelled by `unload` or another song ends quietly.
	 */
	async load(audio: SongAudio): Promise<void> {
		const key = JSON.stringify(audio.stems);
		if (key === this.#songKey) return;
		this.unload();
		this.#songKey = key;
		const abort = new AbortController();
		this.#loading = abort;
		try {
			await this.#loadFiles(audio, key, abort);
		} catch (error) {
			if (abort.signal.aborted || this.#songKey !== key) return;
			this.unload();
			throw error;
		}
	}

	async #loadFiles(audio: SongAudio, key: string, abort: AbortController): Promise<void> {
		const entries = await Promise.all(
			Object.entries(audio.stems).map(async ([stem, url]) => {
				const response = await fetch(url, { signal: abort.signal });
				if (!response.ok) throw new Error(`stem ${stem}: HTTP ${response.status}`);
				return [stem, new Uint8Array(await response.arrayBuffer())] as const;
			})
		);
		if (abort.signal.aborted || this.#songKey !== key) return;
		const files = new Map(entries);
		for (const stem of files.keys()) {
			const gain = this.context.createGain();
			gain.connect(this.songLevel);
			this.#gains.set(stem, gain);
		}
		this.setMix(this.#mix);
		this.#loading = null;
		const build = ++this.#build;
		const transport = await this.#makeTransport(files);
		if (build !== this.#build) {
			transport.dispose?.();
			return;
		}
		this.#transport = transport;
		transport.setKey(this.#key);
		transport.setRate(this.#rate);
		const position = this.#position;
		this.#position = { playing: false };
		this.follow(position);
	}

	/** Stops and lets go of the current song's audio. */
	unload(): void {
		this.#loading?.abort();
		this.#loading = null;
		this.#build++;
		this.#transport?.stop();
		this.#transport?.dispose?.();
		this.#transport = null;
		for (const gain of this.#gains.values()) gain.disconnect();
		this.#gains.clear();
		this.#songKey = null;
	}

	/** The room's key in semitones (MixSettings.key), a live change. The tempo comes with the playback (positionOf). */
	setKey(key: number): void {
		this.#key = key;
		this.#transport?.setKey(key);
	}

	/** Which transport is playing: 'live' (key and tempo through the stretchers) or 'plain'. */
	get engine(): string {
		const transport = this.#transport;
		return transport instanceof SignalsmithTransport && !transport.failure ? 'live' : 'plain';
	}

	/** Why key and tempo are off (the stretchers would not load), or null. */
	get fallback(): string | null {
		const transport = this.#transport;
		return this.#fallback ?? (transport instanceof SignalsmithTransport ? transport.failure : null);
	}

	/** Whether the last song loaded is decoded a piece at a time, or was decoded whole first. */
	streamed = false;

	/** Hears the song engine stop with an error after the song loaded (song-sound.svelte.ts reports it). */
	onTrouble: ((message: string) => void) | null = null;

	/**
	 * The loudest sample sent to the speakers since the last call, 0 to 1: whether the song really
	 * plays, for the sound report (core/sound/sound-report.ts). Read from an analyser on the last node
	 * before the speakers; browsers run an analyser with nothing after it.
	 */
	takePeak(): number {
		this.notePeak();
		const out = this.#peak;
		this.#peak = 0;
		return out;
	}

	/** Looks at the last few ms of sound now; call it often so takePeak covers the time between. */
	notePeak(): void {
		this.#meter.getFloatTimeDomainData(this.#peakData);
		let peak = this.#peak;
		for (const value of this.#peakData) peak = Math.max(peak, Math.abs(value));
		this.#peak = peak;
	}

	/**
	 * The song engine for a song's files, and the transport on it. Opus stems are decoded a piece at
	 * a time where the browser can (WebCodecs); elsewhere they are decoded whole first and handed to
	 * the engine a piece at a time. Key and tempo go through the engine's stretchers, with the song
	 * played as it is if they do not load.
	 */
	async #makeTransport(files: ReadonlyMap<string, Uint8Array>): Promise<StemTransport> {
		const streams = this.streaming && this.context.sampleRate === OPUS_RATE && [...files.values()].every(isOggOpus) && (await canStream());
		const source: ChunkSource = streams ? new OpusSource(files) : await WholeSource.decode(this.context, files);
		this.streamed = streams;
		const engine = await this.makeEngine(this.context, source, this.#gains, stretcherSpecs(source.stems), (message) => this.onTrouble?.(message));
		const all = source.stems.length;
		const voices = (stems: string[]) => (stems.length === all ? engine.voices('whole', null, 0) : engine.voices('direct', stems, null));
		try {
			const transport = SignalsmithTransport.create(engine, voices);
			this.#fallback = null;
			return transport;
		} catch (error) {
			this.#fallback = error instanceof Error ? error.message : String(error);
			return voices(source.stems);
		}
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
		// A new plan (a skip pressed) or a move in the song (a seek: the room moved startedAt at the same
		// tempo) restarts at once; otherwise only real drift does.
		const moved = was.playing && was.startedAt !== position.startedAt && was.rate === position.rate;
		if (was.playing && !moved && samePlan(position.plan, was.plan)) {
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
		let songSeconds = position.plan ? songTimeAt(position.plan, want.songSeconds) : want.songSeconds;
		// A new plan (an ending set or taken back, a skip ahead) changes what comes later, not where the
		// song is now: it carries on from its own place. The clocks differ a little within what is let
		// go as drift, and moving to the room's place was heard as a small cut on each press.
		const at = was.playing ? transport.songTime() : null;
		if (at !== null) {
			const own = at + (want.contextTime - this.context.currentTime) * position.rate;
			if (Math.abs(own - songSeconds) <= MAX_DRIFT_SECONDS) songSeconds = own;
		}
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
