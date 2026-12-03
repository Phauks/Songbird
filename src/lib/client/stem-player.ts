/**
 * Plays a song's four stems on the stage, in sync with the room's clock, each through its own
 * volume so the host's mixer (vocals, drums, bass, other) works live (Trevor, 2026-12-03: full
 * control of all four stems).
 *
 *   transport (one buffer source per stem) -> stem gain -> songLevel -> [limiter] -> speakers
 *
 * Every stem is decoded whole and started on the same AudioContext clock time, so they stay
 * sample-locked (https://developer.mozilla.org/docs/Web/API/AudioBufferSourceNode/start).
 * Pausing stops the sources; resuming starts new ones at the right offset (a buffer source can
 * only be started once, same page).
 *
 * Seams: the transport is a `StemTransport` (ports.ts) so a key and tempo adapter can replace
 * `PlainTransport`; `songLevel` is where per-song loudness evening plugs in.
 */
import type { PlayPlan, SongAudio, StemTransport } from '#lib/core/ports.ts';
import type { MixSettings, Playback } from '#lib/core/queue.ts';

/** The stems the mixer has faders for. A package with others plays them at full level. */
export const MIXER_STEMS = ['vocals', 'drums', 'bass', 'other'] as const;

/** How far playback may drift from the room's clock before it is started again, in seconds. */
export const MAX_DRIFT_SECONDS = 0.08;

/** A transport with no key or tempo change: one AudioBufferSourceNode per stem. */
export class PlainTransport implements StemTransport {
	#sources: AudioBufferSourceNode[] = [];
	#startedAt = 0;
	#offset = 0;
	#playing = false;

	constructor(
		private readonly context: BaseAudioContext,
		private readonly buffers: ReadonlyMap<string, AudioBuffer>,
		private readonly outputs: ReadonlyMap<string, AudioNode>
	) {}

	start(contextTime: number, songSeconds: number, _plan?: PlayPlan): void {
		this.stop();
		// A time already past would start late with no offset change: move both forward together.
		const now = this.context.currentTime;
		const when = Math.max(contextTime, now);
		const offset = Math.max(0, songSeconds + (when - contextTime));
		for (const [stem, buffer] of this.buffers) {
			if (offset >= buffer.duration) continue;
			const source = this.context.createBufferSource();
			source.buffer = buffer;
			source.connect(this.outputs.get(stem)!);
			source.start(when, offset);
			this.#sources.push(source);
		}
		this.#startedAt = when;
		this.#offset = offset;
		this.#playing = true;
	}

	stop(): void {
		for (const source of this.#sources) {
			try {
				source.stop();
			} catch {
				// Already stopped.
			}
			source.disconnect();
		}
		this.#sources = [];
		this.#playing = false;
	}

	setKey(): boolean {
		return false;
	}

	setRate(): boolean {
		return false;
	}

	/** Seconds into the song; negative during a scheduled start's lead-in. */
	songTime(): number | null {
		if (!this.#playing) return null;
		return this.#offset + (this.context.currentTime - this.#startedAt);
	}
}

/** Where the stage is in the song, from the room: playing from a time, or stopped at a point. */
export type Position = { playing: true; startedAt: number } | { playing: false };

export function positionOf(playback: Playback | null): Position {
	if (!playback || playback.pausedAt !== null || playback.held) return { playing: false };
	return { playing: true, startedAt: playback.startedAt };
}

/**
 * Where the transport should start, on the audio clock, for a song that started (or will start)
 * at `startedAt` on the server's clock. Pure, so it is tested without Web Audio.
 */
export function schedule(startedAt: number, serverNow: number, contextNow: number, lead = 0.05) {
	const untilStart = (startedAt - serverNow) / 1000;
	if (untilStart >= lead) return { contextTime: contextNow + untilStart, songSeconds: 0 };
	return { contextTime: contextNow + lead, songSeconds: lead - untilStart };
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
	#limiter: DynamicsCompressorNode | null = null;

	/** `serverNow` gives the room server's clock in milliseconds (RoomConnection.serverNow). */
	constructor(
		private readonly serverNow: () => number,
		context = new AudioContext({ latencyHint: 'playback' })
	) {
		this.context = context;
		this.songLevel = context.createGain();
		this.songLevel.connect(context.destination);
	}

	/**
	 * Per-song level as a gain (1 = unchanged), for even volume (sound.ts songLevel). Glides over
	 * about 50 ms so a change mid-song does not click.
	 */
	setSongLevel(gain: number): void {
		const safe = Number.isFinite(gain) ? Math.max(0, Math.min(8, gain)) : 1;
		this.songLevel.gain.setTargetAtTime(safe, this.context.currentTime, 0.05);
	}

	/**
	 * Puts a limiter after the song level, for when even volume raises a quiet song enough to clip
	 * (sound.ts `level.limiter`). Settings from the "Even out volume" thread: threshold -1 dB,
	 * ratio 20, attack 1 ms, release 100 ms.
	 */
	setLimiter(on: boolean): void {
		if (on === (this.#limiter !== null)) return;
		this.songLevel.disconnect();
		if (on) {
			const limiter = this.context.createDynamicsCompressor();
			limiter.threshold.value = -1;
			limiter.knee.value = 0;
			limiter.ratio.value = 20;
			limiter.attack.value = 0.001;
			limiter.release.value = 0.1;
			limiter.connect(this.context.destination);
			this.songLevel.connect(limiter);
			this.#limiter = limiter;
		} else {
			this.#limiter?.disconnect();
			this.#limiter = null;
			this.songLevel.connect(this.context.destination);
		}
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
		this.#transport = new PlainTransport(this.context, buffers, this.#gains);
		this.setMix(this.#mix);
		this.#loading = null;
		const position = this.#position;
		this.#position = { playing: false };
		this.follow(position);
	}

	/** Stops and lets go of the current song's audio. */
	unload(): void {
		this.#loading?.abort();
		this.#loading = null;
		this.#transport?.stop();
		this.#transport = null;
		for (const gain of this.#gains.values()) gain.disconnect();
		this.#gains.clear();
		this.#songKey = null;
	}

	/** Mixer levels (0 to 100) to stem volumes. Changes glide over about 20 ms, so no clicks. */
	setMix(mix: Partial<MixSettings>): void {
		this.#mix = mix;
		const now = this.context.currentTime;
		for (const [stem, gain] of this.#gains) {
			const level = (MIXER_STEMS as readonly string[]).includes(stem) ? (mix[stem as keyof MixSettings] ?? 100) : 100;
			gain.gain.setTargetAtTime(Math.max(0, Math.min(100, level)) / 100, now, 0.02);
		}
	}

	/**
	 * Follows the room: starts, stops or moves playback to match. Cheap to call often; it restarts
	 * only on a change or real drift.
	 */
	follow(position: Position): void {
		const transport = this.#transport;
		const same =
			position.playing === this.#position.playing &&
			(!position.playing || (this.#position.playing && position.startedAt === this.#position.startedAt));
		this.#position = position;
		if (!transport) return;
		if (!position.playing) {
			if (!same || transport.songTime() !== null) transport.stop();
			return;
		}
		const serverNow = this.serverNow();
		if (same) {
			const at = transport.songTime();
			const expected = (serverNow - position.startedAt) / 1000;
			if (at !== null && Math.abs(at - expected) <= MAX_DRIFT_SECONDS) return;
		}
		const want = schedule(position.startedAt, serverNow, this.context.currentTime);
		transport.start(want.contextTime, want.songSeconds);
	}

	/** Seconds into the song as heard, for lyrics, the notes lane and scoring; null when silent. */
	songTime(): number | null {
		return this.#transport?.songTime() ?? null;
	}

	/** Stops and lets go of the audio; the AudioContext stays, since the stage shares it. */
	close(): void {
		this.unload();
		this.songLevel.disconnect();
		this.#limiter?.disconnect();
		this.#limiter = null;
	}
}
