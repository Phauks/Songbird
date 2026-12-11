/**
 * Decodes a song's Ogg Opus stems a few seconds at a time with the browser's own decoder
 * (WebCodecs AudioDecoder, https://developer.mozilla.org/docs/Web/API/AudioDecoder), so a device
 * keeps only the part of the song it is about to play (core/playback/stem-window.ts). In Chromium
 * it decoded 10 s of all seven stems of a 4:24 song in 0.22 s, and the whole song in 2.3 s against
 * 4.1 s for decodeAudioData (our own test, thread "Fix slow, choppy playback on phone",
 * 2026-12-11). A browser without it decodes the song whole first (`WholeSource`).
 */
import { firstPacketFor, OPUS_RATE, packetData, packetLength, readOggOpus, type OggOpus } from '#lib/core/playback/ogg-opus.ts';
import { toChunk, type Chunk } from '#lib/core/playback/stem-window.ts';

/** Seconds in one decoded chunk: our own choice, small enough to start a song quickly. */
export const CHUNK_SECONDS = 2;
export const CHUNK_SAMPLES = CHUNK_SECONDS * OPUS_RATE;

/** Whether this browser can decode Opus a piece at a time. */
export async function canStream(): Promise<boolean> {
	if (typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') return false;
	try {
		const { supported } = await AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels: 2 });
		return supported === true;
	} catch {
		return false;
	}
}

/** One stem's compressed file and the decoder that turns its chunks into samples. */
export class StemDecoder {
	readonly ogg: OggOpus;
	#queue: Promise<unknown> = Promise.resolve();
	#closed = false;

	constructor(bytes: Uint8Array) {
		this.ogg = readOggOpus(bytes);
	}

	/** Chunks in the song: the last one may be shorter. */
	get chunks(): number {
		return Math.ceil(this.ogg.length / CHUNK_SAMPLES);
	}

	/** Decodes chunk `index` (song samples index * CHUNK_SAMPLES on). One at a time per stem. */
	decode(index: number): Promise<Chunk> {
		const next = this.#queue.then(() => this.#decode(index));
		this.#queue = next.catch(() => undefined);
		return next;
	}

	close(): void {
		this.#closed = true;
	}

	async #decode(index: number): Promise<Chunk> {
		if (this.#closed) throw new Error('closed');
		const ogg = this.ogg;
		const { head, channels, length, starts } = ogg;
		const from = index * CHUNK_SAMPLES;
		const to = Math.min(length, from + CHUNK_SAMPLES);
		const size = Math.max(0, to - from);
		const left = new Float32Array(size);
		const right = channels > 1 ? new Float32Array(size) : left;
		const first = firstPacketFor(ogg, from);
		let last = first;
		while (last < ogg.count && starts[last] < to) last++;
		let k = first;
		let most = 0;
		for (let i = first; i < last; i++) most = Math.max(most, packetLength(ogg, i));
		const plane = new Float32Array(most || 5760);
		let failed: unknown = null;
		const decoder = new AudioDecoder({
			output: (data) => {
				try {
					const packetStart = starts[k++];
					const frames = data.numberOfFrames;
					// The overlap of this packet's samples with the chunk.
					const start = Math.max(from, packetStart);
					const end = Math.min(to, packetStart + frames);
					if (end > start) {
						for (let c = 0; c < Math.min(2, channels); c++) {
							const into = c === 0 ? left : right;
							const buf = plane.length >= frames ? plane.subarray(0, frames) : new Float32Array(frames);
							data.copyTo(buf, { planeIndex: c, format: 'f32-planar' });
							into.set(buf.subarray(start - packetStart, end - packetStart), start - from);
						}
					}
				} catch (error) {
					failed = error;
				} finally {
					data.close();
				}
			},
			error: (error) => (failed = error)
		});
		decoder.configure({ codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels: channels, description: head });
		for (let i = first; i < last; i++) {
			decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((starts[i] * 1e6) / OPUS_RATE), data: packetData(ogg, i) }));
		}
		await decoder.flush();
		decoder.close();
		if (failed) throw failed instanceof Error ? failed : new Error(String(failed));
		return toChunk(from, left, right);
	}
}

/** Where the song engine gets every stem's samples, one chunk at a time (song-engine.ts). */
export interface ChunkSource {
	readonly stems: string[];
	/** The song's length in samples, at the engine's rate. */
	readonly length: number;
	/** Chunk `index` of every stem. */
	decode(index: number): Promise<Map<string, Chunk>>;
	close(): void;
}

/** Ogg Opus stems decoded a piece at a time: only what is about to play is ever decoded. */
export class OpusSource implements ChunkSource {
	readonly #decoders: Map<string, StemDecoder>;

	constructor(files: ReadonlyMap<string, Uint8Array>) {
		this.#decoders = new Map([...files].map(([stem, bytes]) => [stem, new StemDecoder(bytes)]));
	}

	get stems(): string[] {
		return [...this.#decoders.keys()];
	}

	get length(): number {
		return Math.max(...[...this.#decoders.values()].map((d) => d.ogg.length));
	}

	async decode(index: number): Promise<Map<string, Chunk>> {
		const out = new Map<string, Chunk>();
		await Promise.all([...this.#decoders].map(async ([stem, decoder]) => out.set(stem, await decoder.decode(index))));
		return out;
	}

	close(): void {
		for (const d of this.#decoders.values()) d.close();
	}
}

/**
 * Stems decoded whole by the browser (decodeAudioData), where it cannot decode Opus a piece at a
 * time or the files are not Opus. The engine still gets them a chunk at a time, so this page holds
 * the song once and the engine only the part about to play.
 */
export class WholeSource implements ChunkSource {
	constructor(private readonly buffers: ReadonlyMap<string, AudioBuffer>) {}

	static async decode(context: BaseAudioContext, files: ReadonlyMap<string, Uint8Array>): Promise<WholeSource> {
		const entries = await Promise.all([...files].map(async ([stem, bytes]) => [stem, await context.decodeAudioData(bytes.slice().buffer)] as const));
		return new WholeSource(new Map(entries));
	}

	get stems(): string[] {
		return [...this.buffers.keys()];
	}

	get length(): number {
		return Math.max(...[...this.buffers.values()].map((b) => b.length));
	}

	async decode(index: number): Promise<Map<string, Chunk>> {
		const from = index * CHUNK_SAMPLES;
		const out = new Map<string, Chunk>();
		for (const [stem, buffer] of this.buffers) {
			const to = Math.min(buffer.length, from + CHUNK_SAMPLES);
			const left = buffer.getChannelData(0).subarray(from, to);
			const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1).subarray(from, to) : left;
			out.set(stem, toChunk(from, left, right));
		}
		return out;
	}

	close(): void {}
}
