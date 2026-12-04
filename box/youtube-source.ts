/**
 * AudioSource adapter: YouTube official uploads (Trevor, 2026-12-03). The Rust processor does the
 * searching and downloading with the `yt-dlp` crate, which drives the standalone yt-dlp binary;
 * Deno solves YouTube's JavaScript challenges (https://github.com/yt-dlp/yt-dlp/wiki/EJS).
 * Choosing which upload to use stays in src/lib/core/songs/audio-match.ts.
 *
 *   songbird-processor search --title T --artist A [--video]
 *   songbird-processor fetch --id ID --out DIR [--video]
 */
import type { AudioCandidate, AudioSource, FetchOptions, RawAudio } from '../src/lib/core/ports.ts';
import { youtubeCandidates, type YouTubeFound } from '../src/lib/core/prep/prep.ts';
import type { ProcessorEvent } from '../src/lib/core/prep/separation.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { runProcessor } from './separator.ts';

export interface YouTubeOptions {
	/** songbird-processor. */
	bin: string;
	/** Where downloads are kept: <downloadsDir>/<video id>.m4a. */
	downloadsDir: string;
	/** The standalone yt-dlp binary; else $SONGBIRD_YTDLP, else the PATH. */
	ytdlp?: string;
	/** Deno, which yt-dlp needs for YouTube; else $SONGBIRD_DENO, else the PATH. */
	deno?: string;
	/** Also search for official music videos (the stage's video mode). */
	video?: () => boolean;
}

export class YouTubeSource implements AudioSource {
	readonly id = 'youtube';

	constructor(private readonly options: YouTubeOptions) {}

	#toolArgs(): string[] {
		const args: string[] = [];
		if (this.options.ytdlp) args.push('--ytdlp', this.options.ytdlp);
		if (this.options.deno) args.push('--deno', this.options.deno);
		return args;
	}

	async find(song: Song): Promise<AudioCandidate[]> {
		const args = ['search', '--title', song.title, '--artist', song.artist, ...this.#toolArgs()];
		if (this.options.video?.()) args.push('--video');
		const done = await runProcessor(this.options.bin, args);
		return youtubeCandidates((done.found as YouTubeFound[] | undefined) ?? []);
	}

	async fetch(candidate: AudioCandidate, options: FetchOptions = {}): Promise<RawAudio> {
		return this.fetchWithProgress(candidate, options);
	}

	/** Like `fetch`, reporting download progress (0 to 1) as it goes. */
	async fetchWithProgress(
		candidate: AudioCandidate,
		options: FetchOptions = {},
		onProgress?: (fraction: number) => void
	): Promise<RawAudio> {
		const args = ['fetch', '--id', candidate.ref, '--out', this.options.downloadsDir, ...this.#toolArgs()];
		if (options.video) args.push('--video');
		const done = await runProcessor(this.options.bin, args, (event: ProcessorEvent) => {
			if (event.event === 'progress' && typeof event.fraction === 'number') {
				// With video, audio is the first half of the work.
				const share = options.video ? (event.stream === 'video' ? 0.5 + event.fraction / 2 : event.fraction / 2) : event.fraction;
				onProgress?.(share);
			}
		});
		const fetched = done.fetched as
			| { path: string; codec: string; bitrate_kbps: number | null; video_path: string | null }
			| undefined;
		if (!fetched?.path) throw new Error('songbird-processor finished without a file');
		return {
			path: fetched.path,
			codec: fetched.codec,
			bitrateKbps: fetched.bitrate_kbps ?? undefined,
			videoPath: fetched.video_path ?? undefined
		};
	}
}
