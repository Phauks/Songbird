/**
 * The song engine's main-thread side: feeds the engine's AudioWorklet (song-engine.worklet.ts) the
 * song a few seconds at a time and tells it what to play. Every stem, played as it is or through
 * the key and tempo stretchers, comes from that one worklet, which holds the decoded part of the
 * song once: about 25 s around where the song is, as 16-bit samples, instead of the whole song
 * decoded twice (thread
 * "Fix slow, choppy playback on phone", 2026-12-11; Trevor picked "Stream and one engine at once").
 *
 * `SongEngine` owns the chunk source (stem-decoder.ts), the worklet and the decoded window. Each
 * `PlainVoices` is one group of voices on it, every stem or only the ones kept in key, at the song's
 * own speed, with the voices, fades and timing of voices.ts, so the room's clock, skipped intros
 * and breaks and restarts work as before. Key and tempo (signalsmith-transport.ts) drive the
 * worklet's stretchers through `stretcher()`.
 */
import type { PlayPlan } from '#lib/core/ports.ts';
import { playedTimeAt, songTimeAt } from '#lib/core/playback/trim.ts';
import { OPUS_RATE } from '#lib/core/playback/ogg-opus.ts';
import { toFrames } from '#lib/core/playback/stem-window.ts';
import type { GainCall, StretchChange } from '#lib/core/playback/stretch-timeline.ts';
import { SEEK_STEP_SECONDS } from '#lib/core/playback/timeline.ts';
import { RESTART_FADE, voicesFor, type Voice } from '#lib/core/playback/voices.ts';
import type { DirectTransport } from './signalsmith-transport.ts';
import { CHUNK_SAMPLES, type ChunkSource } from './stem-decoder.ts';
import type { SongEngineMessage, SongEngineReply, StretcherSpec } from './song-engine.worklet.ts';
import engineUrl from './song-engine.worklet.ts?worker&url';

/**
 * Seconds decoded ahead of what plays, and kept behind it. Ahead is our own choice: 10 s of all
 * seven stems decoded in 0.22 s in Chromium, so 10 s leaves a wide margin, and 20 s held twice the
 * memory (thread "Fix slow, choppy playback on phone", 2026-12-11). Behind is at least one Back step
 * of the player, so Back plays at once with nothing new to decode (Trevor, 2026-12-11: "decoded
 * sound should be kept 5 seconds behind at the minimum"); the Back step is 15 s, about 20 MB of
 * 16-bit samples for seven stereo stems.
 */
export const AHEAD_SECONDS = 10;
export const BEHIND_SECONDS = Math.max(5, SEEK_STEP_SECONDS);
/** How often the window is topped up, in ms. */
const FEED_EVERY_MS = 250;

/**
 * Song sample ranges [from, to) wanted decoded now for voices at audio time `now`: what they play
 * in the next AHEAD_SECONDS of song, and BEHIND_SECONDS before it. Stopped, the same around where
 * the song stopped (`stoppedAt`), so a play after a pause is heard at once. At a tempo the voices
 * move `rate` song seconds a second (voices.ts). Pure, for tests.
 */
export function wantedRanges(
	voices: readonly Voice[],
	now: number,
	stoppedAt: number | null,
	length: number,
	sampleRate = OPUS_RATE,
	rate = 1
): [number, number][] {
	const out: [number, number][] = [];
	const add = (from: number, to: number) => {
		const a = Math.max(0, Math.floor(from * sampleRate));
		const b = Math.min(length, Math.ceil(to * sampleRate));
		if (b > a) out.push([a, b]);
	};
	const live = voices.filter((v) => v.stop === null || v.stop > now);
	if (live.length === 0) {
		if (stoppedAt !== null) add(stoppedAt - BEHIND_SECONDS, stoppedAt + AHEAD_SECONDS / 2);
		return out;
	}
	let budget = AHEAD_SECONDS;
	live.forEach((v, i) => {
		if (budget <= 0) return;
		const from = v.offset + Math.max(0, now - v.at) * rate;
		const until = v.stop === null ? Infinity : v.offset + (v.stop - v.at) * rate;
		const to = Math.min(until, from + budget);
		add(from - (i === 0 ? BEHIND_SECONDS : 0), to);
		budget -= to - from;
	});
	return out;
}

/** The chunk indexes covering these ranges, in song order. Pure, for tests. */
export function chunksFor(ranges: readonly [number, number][]): number[] {
	const out = new Set<number>();
	for (const [from, to] of ranges) for (let k = Math.floor(from / CHUNK_SAMPLES); k * CHUNK_SAMPLES < to; k++) out.add(k);
	return [...out].sort((a, b) => a - b);
}

/**
 * Chunks in the order to decode them: from the one playing at song sample `at` on, then the ones
 * behind it, so a jump is heard as soon as its first chunk is ready. Pure, for tests.
 */
export function nearestFirst(chunks: readonly number[], at: number | null): number[] {
	if (at === null) return [...chunks];
	const here = Math.floor(at / CHUNK_SAMPLES);
	return [...chunks.filter((k) => k >= here), ...chunks.filter((k) => k < here)];
}

/** What the key and tempo transport tells the engine to keep decoded, and where it is in the song. */
export interface EngineFollower {
	ranges(): [number, number][];
	songTime(): number | null;
}

/** The AudioParam calls the stretchers' gains take. */
export interface Ramp {
	cancelScheduledValues(time: number): void;
	setValueAtTime(value: number, time: number): void;
	linearRampToValueAtTime(value: number, time: number): void;
}

/** One stretcher in the engine, as signalsmith-transport.ts drives it. */
export interface StretcherHandle {
	/** Replaces its changes still to come (stretch-timeline.ts). */
	schedule(changes: StretchChange[]): void;
	/** Its whole output, for a faded ending and to hand over to the plain stems. */
	fade: Ramp;
	/** Its gated stems (the drums, out of key changes). */
	gate: Ramp;
}

export class SongEngine {
	readonly #groups = new Set<PlainVoices>();
	/** Chunk indexes sent to the worklet. */
	#held = new Set<number>();
	#busy = false;
	#again = false;
	#timer: ReturnType<typeof setInterval>;
	#disposed = false;
	/** The key and tempo transport, while it plays. */
	follower: EngineFollower | null = null;

	private constructor(
		readonly context: BaseAudioContext,
		private readonly node: AudioWorkletNode,
		private readonly source: ChunkSource
	) {
		this.#timer = setInterval(() => void this.feed(), FEED_EVERY_MS);
		node.port.onmessage = (event: MessageEvent<SongEngineReply>) => {
			if (event.data.type !== 'failed') return;
			this.stretchFailure = event.data.message;
			this.onStretchFailure?.();
		};
	}

	/** Why the stretchers did not load (key and tempo are then off), or null. They load when first asked to play. */
	stretchFailure: string | null = null;
	/** Hears the stretchers fail to load. */
	onStretchFailure: (() => void) | null = null;
	/** Hears the engine stop decoding or playing with an error (for the sound report, sound-report.ts). */
	onTrouble: ((message: string) => void) | null = null;

	/**
	 * Loads the worklet, joins one output per stem to `outputs`, and decodes the song's first
	 * seconds. Throws where there is no AudioWorklet. The stretchers load in the worklet the first
	 * time one is asked to play; if they fail, the engine plays the song as it is (`stretchFailure`).
	 */
	static async create(
		context: BaseAudioContext,
		source: ChunkSource,
		outputs: ReadonlyMap<string, AudioNode>,
		stretchers: StretcherSpec[],
		onTrouble?: (message: string) => void
	): Promise<SongEngine> {
		await context.audioWorklet.addModule(engineUrl);
		const stems = source.stems;
		const node = new AudioWorkletNode(context, 'songbird-song-engine', {
			numberOfInputs: 0,
			numberOfOutputs: stems.length,
			outputChannelCount: stems.map(() => 2),
			processorOptions: { stems, stretchers }
		});
		stems.forEach((stem, i) => node.connect(outputs.get(stem)!, i));
		const engine = new SongEngine(context, node, source);
		engine.onTrouble = onTrouble ?? null;
		node.onprocessorerror = () => {
			console.error('The song engine stopped with an error');
			engine.onTrouble?.('engine stopped with an error');
		};
		await engine.load(0);
		return engine;
	}

	get stems(): string[] {
		return this.source.stems;
	}

	/** The song's length in samples. */
	get length(): number {
		return this.source.length;
	}

	/**
	 * A group of voices playing `stems` (every stem when null). `ready` is the song second kept
	 * decoded before it first plays (the start of the song for the group playing every stem).
	 */
	voices(name: string, stems: string[] | null, ready: number | null): PlainVoices {
		const group = new PlainVoices(this, name, stems);
		group.stoppedAt = ready;
		this.#groups.add(group);
		return group;
	}

	/** A stretcher of the worklet, by its spec's name. */
	stretcher(name: string): StretcherHandle {
		const gain = (line: 'fade' | 'gate'): Ramp => {
			const send = (call: GainCall) => this.post({ type: 'gain', stretcher: name, line, call });
			return {
				cancelScheduledValues: (time: number) => send({ op: 'cancel', value: 0, time }),
				setValueAtTime: (value: number, time: number) => send({ op: 'set', value, time }),
				linearRampToValueAtTime: (value: number, time: number) => send({ op: 'ramp', value, time })
			};
		};
		return {
			schedule: (changes) => {
				this.post({ type: 'schedule', stretcher: name, changes });
				void this.feed();
			},
			fade: gain('fade'),
			gate: gain('gate')
		};
	}

	post(message: SongEngineMessage, transfer: Transferable[] = []): void {
		if (!this.#disposed) this.node.port.postMessage(message, transfer);
	}

	/** Song sample ranges wanted decoded now. */
	wanted(): [number, number][] {
		const now = this.context.currentTime;
		const rate = this.context.sampleRate;
		const ranges = [...this.#groups].flatMap((g) => wantedRanges(g.planned, now, g.stoppedAt, this.length, rate));
		return [...ranges, ...(this.follower?.ranges() ?? [])];
	}

	/** Tops the window up: decodes what is wanted and not held, the chunk playing first, then lets go of the rest. */
	async feed(): Promise<void> {
		if (this.#disposed) return;
		if (this.#busy) {
			this.#again = true;
			return;
		}
		this.#busy = true;
		try {
			do {
				this.#again = false;
				const chunks = nearestFirst(chunksFor(this.wanted()), this.#playingSample());
				for (const k of chunks) {
					if (this.#disposed || this.#again) break;
					if (!this.#held.has(k)) await this.load(k);
				}
				if (this.#again) continue;
				const keep = new Set(chunksFor(this.wanted()));
				for (const k of [...this.#held]) if (!keep.has(k)) this.#held.delete(k);
				this.post({ type: 'keep', ranges: [...keep].map((k) => [k * CHUNK_SAMPLES, (k + 1) * CHUNK_SAMPLES]) });
			} while (this.#again && !this.#disposed);
		} catch (error) {
			if (!this.#disposed) {
				console.error('Song decoding stopped:', error);
				this.onTrouble?.(`decoding stopped: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
			}
		} finally {
			this.#busy = false;
		}
	}

	/** The song sample playing now (the earliest of what plays), or null. */
	#playingSample(): number | null {
		const times = [...[...this.#groups].map((g) => g.songTime()), this.follower?.songTime() ?? null].filter((t): t is number => t !== null);
		return times.length ? Math.floor(Math.min(...times) * this.context.sampleRate) : null;
	}

	/** Decodes chunk `k` of every stem and sends it to the worklet. */
	async load(k: number): Promise<void> {
		if (k < 0 || k * CHUNK_SAMPLES >= this.length) return;
		const decoded = await this.source.decode(k);
		if (this.#disposed) return;
		for (const [stem, chunk] of decoded) {
			// A mono stem's two sides are one array, sent once (the copy keeps them one).
			const buffers = chunk.right === chunk.left ? [chunk.left.buffer] : [chunk.left.buffer, chunk.right.buffer];
			this.post({ type: 'chunk', stem, chunk }, buffers);
		}
		this.#held.add(k);
	}

	/** Samples decoded and sent to the worklet now, every stem together. */
	get heldSamples(): number {
		return this.#held.size * CHUNK_SAMPLES * this.stems.length;
	}

	dispose(): void {
		if (this.#disposed) return;
		this.post({ type: 'keep', ranges: [] });
		this.#disposed = true;
		clearInterval(this.#timer);
		this.follower = null;
		this.node.disconnect();
		this.source.close();
	}
}

/** One group of voices on the engine: a `DirectTransport` at the song's own speed. */
export class PlainVoices implements DirectTransport {
	planned: Voice[] = [];
	stoppedAt: number | null = 0;
	#startedAt = 0;
	#offset = 0;
	#plan: PlayPlan | undefined;
	#playedAtStart = 0;
	#playing = false;

	constructor(
		private readonly engine: SongEngine,
		readonly name: string,
		private readonly stems: string[] | null
	) {}

	start(contextTime: number, songSeconds: number, plan?: PlayPlan, joining = false): void {
		if (songSeconds < 0) [contextTime, songSeconds] = [contextTime - songSeconds, 0];
		const context = this.engine.context;
		const when = Math.max(contextTime, context.currentTime);
		const offset = Math.max(0, songSeconds + (when - contextTime));
		const voices = voicesFor(plan, when, offset, 1);
		// The old voices fade out as the new ones fade in at the same point, so a resync is not heard.
		if ((this.#playing || joining) && voices[0] && voices[0].fadeIn === 0) voices[0] = { ...voices[0], fadeIn: RESTART_FADE, smooth: true };
		const rate = context.sampleRate;
		this.engine.post({
			type: 'voices',
			group: this.name,
			stems: this.stems,
			voices: voices.map((v) => toFrames(v, rate)),
			release: Math.round(when * rate),
			releaseFrames: Math.round(RESTART_FADE * rate)
		});
		this.planned = voices;
		this.#startedAt = when;
		this.#offset = voices[0]?.offset ?? offset;
		this.#plan = plan;
		this.#playedAtStart = plan ? (playedTimeAt(plan, this.#offset) ?? 0) : 0;
		this.#playing = voices.length > 0;
		this.stoppedAt = null;
		void this.engine.feed();
	}

	/** Stops now, or fades out over RESTART_FADE from `when`. */
	stop(when?: number): void {
		const context = this.engine.context;
		const rate = context.sampleRate;
		const at = when ?? context.currentTime;
		if (this.#playing) this.stoppedAt = this.songTime();
		this.engine.post({ type: 'stop', group: this.name, release: Math.round(at * rate), releaseFrames: when === undefined ? 0 : Math.round(RESTART_FADE * rate) });
		this.planned = [];
		this.#playing = false;
	}

	setKey(): boolean {
		return false;
	}

	/** At the song's own speed only: the stretchers play other tempos. */
	setRate(rate: number): boolean {
		return rate === 1;
	}

	/** Lets go of the whole engine (every group on it). */
	dispose(): void {
		this.engine.dispose();
	}

	songTime(): number | null {
		if (!this.#playing) return null;
		const played = this.engine.context.currentTime - this.#startedAt;
		if (!this.#plan || played < 0) return this.#offset + played;
		return songTimeAt(this.#plan, this.#playedAtStart + played);
	}
}
