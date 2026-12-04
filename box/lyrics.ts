/**
 * Lyrics for a prepared song, on the hub: words from LRCLIB (only title, artist, album and
 * length are sent), then every word timed against the song's own vocal stem by the Rust
 * `songbird-lyrics` binary (lyrics/), which runs audio.cpp's Qwen3 forced aligner on this
 * machine. Audio never leaves the device (Trevor, 2026-12-03).
 *
 *   cargo build --release -p songbird-lyrics
 *   target/release/songbird-lyrics install --models-dir .box-data/models --asr
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	cachedLyricsUsable,
	lrclibArgs,
	lyricsTextFromFetch,
	parseTimedLyrics,
	timedLyricsProblems,
	type FetchDone
} from '../src/lib/core/lyrics/lyrics.ts';
import type { LyricsAligner, LyricsSource, LyricsText, TimedLyrics } from '../src/lib/core/ports.ts';
import type { ProcessorEvent } from '../src/lib/core/prep/separation.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { runProcessor } from './separator.ts';

export interface LyricsOptions {
	/** Path to the songbird-lyrics binary. */
	bin: string;
	modelsDir: string;
	/** audio.cpp backend: cpu, cuda, vulkan, metal or best. Default: best. */
	backend?: string;
	/** Path to audiocpp_cli, when it is not on the PATH or in $SONGBIRD_AUDIOCPP. */
	engine?: string;
	onProgress?: (event: ProcessorEvent) => void;
}

/** LyricsSource adapter: LRCLIB through `songbird-lyrics fetch`. */
export class LrclibSource implements LyricsSource {
	readonly id = 'lrclib';
	constructor(private readonly bin: string) {}

	async find(song: Song): Promise<LyricsText | null> {
		const done = await runProcessor(this.bin, lrclibArgs(song));
		return lyricsTextFromFetch(done as unknown as FetchDone);
	}
}

/** LyricsAligner adapter: `songbird-lyrics align` on a vocal stem. */
export class SongbirdAligner implements LyricsAligner {
	readonly id = 'songbird-align';
	model = '';
	constructor(private readonly options: LyricsOptions) {}

	/** The installed aligner's tag (engine, model and hash), also stored as ModelSet.alignment. */
	async tag(): Promise<string> {
		if (!this.model) {
			const done = await runProcessor(this.options.bin, ['models', '--models-dir', this.options.modelsDir]);
			if (typeof done.tag !== 'string') throw new Error('songbird-lyrics did not report its model');
			if (done.installed !== true)
				throw new Error(`alignment model not installed; run songbird-lyrics install --models-dir ${this.options.modelsDir}`);
			this.model = done.tag;
		}
		return this.model;
	}

	async align(text: LyricsText, vocalsPath: string, outPath?: string): Promise<TimedLyrics> {
		const o = this.options;
		const out = outPath ?? `${vocalsPath}.lyrics.json`;
		const input = `${out}.source.json`;
		await writeFile(input, JSON.stringify({ lines: text.lines }));
		const args = [
			'align',
			'--vocals', vocalsPath,
			'--lyrics', input,
			'--models-dir', o.modelsDir,
			'--backend', o.backend ?? 'best',
			'--out', out
		];
		if (text.language) args.push('--language', text.language);
		if (o.engine) args.push('--engine', o.engine);
		await runProcessor(o.bin, args, o.onProgress);
		const timed = parseTimedLyrics(JSON.parse(await readFile(out, 'utf8')));
		timed.source = `${text.source}+${this.id}`;
		const problems = timedLyricsProblems(timed);
		if (problems.length) throw new Error(`timed lyrics look wrong: ${problems.slice(0, 3).join('; ')}`);
		await writeFile(out, JSON.stringify(timed));
		return timed;
	}
}

/**
 * Timed lyrics for one prepared song. Reads `<packageDir>/lyrics.json` when it was made by the
 * installed aligner; otherwise fetches the words, aligns them to `<packageDir>/vocals.wav` and
 * writes that file. Resolves null when the song is instrumental or no lyrics were found; rejects
 * with a reason the admin screen can show for anything else.
 */
export async function lyricsFor(song: Song, packageDir: string, options: LyricsOptions): Promise<TimedLyrics | null> {
	const aligner = new SongbirdAligner(options);
	const tag = await aligner.tag();
	const out = join(packageDir, 'lyrics.json');
	if (existsSync(out)) {
		try {
			const cached = parseTimedLyrics(JSON.parse(await readFile(out, 'utf8')));
			if (cachedLyricsUsable(cached, tag)) return cached;
		} catch {
			// Unreadable cache: make it again.
		}
	}
	const text = await new LrclibSource(options.bin).find(song);
	if (!text || text.instrumental || text.lines.length === 0) return null;
	return aligner.align(text, join(packageDir, 'vocals.wav'), out);
}
