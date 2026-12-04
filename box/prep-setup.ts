/**
 * Builds the room server's song preparation from the environment, so box/server.ts stays short.
 *
 * Tools, each found by its variable, then next to the room server's own program (how the desktop
 * app bundles them), then in this repository's build folders, then on the PATH:
 *
 * - SONGBIRD_PROCESSOR: songbird-processor (processor/, `cargo build --release`)
 * - SONGBIRD_LYRICS: songbird-lyrics (lyrics/, `cargo build --release -p songbird-lyrics`); its aligner model
 *   goes in the same models folder (`songbird-lyrics install --asr --models-dir ...`)
 * - SONGBIRD_YTDLP: the standalone yt-dlp binary (https://github.com/yt-dlp/yt-dlp/releases)
 * - SONGBIRD_DENO: Deno, which yt-dlp needs for YouTube (https://github.com/yt-dlp/yt-dlp/wiki/EJS)
 * - SONGBIRD_AUDIOCPP: audio.cpp's audiocpp_cli (processor/README.md, Setup)
 * - SONGBIRD_MODELS: the separation models folder (default DATA_DIR/models)
 * - SONGBIRD_BACKEND: cpu, cuda, vulkan, metal or best (default best)
 * - SONGBIRD_BEATS: full (default) or small, the Beat This! model that finds beats and bars
 *
 * In the desktop app, yt-dlp, Deno and audio.cpp come from the data folder's tools/ instead,
 * where the app fetches them on first run (box/tools.ts, docs/releasing.md).
 */
import { existsSync } from 'node:fs';
import { beatModelSize, ProcessorSongMapper } from './beats.ts';
import { dirname, join } from 'node:path';
import { ProcessorLoudness } from './loudness.ts';
import { lyricsFor } from './lyrics.ts';
import { ProcessorMelody } from './melody.ts';
import { SongPrep, type LyricsStep, type PrepOptions } from './prep.ts';
import { ProcessorSeparator, runProcessor, type RemoteSeparation } from './separator.ts';
import { toolPaths } from './tools.ts';
import { YouTubeSource } from './youtube-source.ts';

const EXE = process.platform === 'win32' ? '.exe' : '';

/** The first of `names` that exists in one of the usual places, else the bare name (PATH). */
export function findTool(variable: string, names: string[]): string {
	const set = process.env[variable];
	if (set) return set;
	const here = dirname(process.execPath);
	const repo = join(import.meta.dir, '..');
	const places = [here, join(here, 'bin'), join(repo, 'target', 'release'), join(repo, '.box-data', 'bin')];
	for (const place of places)
		for (const name of names) {
			const path = join(place, name + EXE);
			if (existsSync(path)) return path;
		}
	return names[0] + EXE;
}

export function createPrep(
	options: {
		dataDir: string;
		stemsDir: string;
		lyrics?: LyricsStep;
		toolsDir?: string;
		/** A rented GPU machine, when the host turns one on (box/rented-gpu.ts). */
		remote?: RemoteSeparation;
	} & Pick<
		PrepOptions,
		'videoMode' | 'onChange' | 'onPlayable' | 'onFailed' | 'settings' | 'downloadUrl' | 'dropDownload' | 'ready'
	>
): SongPrep {
	const bin = findTool('SONGBIRD_PROCESSOR', ['songbird-processor']);
	// The desktop app's own copies (tools/) unless a variable says otherwise. They may not be
	// there yet when this runs; jobs wait for them (`ready`).
	const fetched = options.toolsDir ? toolPaths(options.toolsDir) : null;
	const ytdlp = process.env.SONGBIRD_YTDLP || fetched?.ytdlp || findTool('SONGBIRD_YTDLP', ['yt-dlp', 'yt-dlp_linux', 'yt-dlp_macos']);
	const deno = process.env.SONGBIRD_DENO || fetched?.deno || findTool('SONGBIRD_DENO', ['deno']);
	const engine = process.env.SONGBIRD_AUDIOCPP || fetched?.audiocpp || undefined;
	const modelsDir = process.env.SONGBIRD_MODELS ?? join(options.dataDir, 'models');
	const youtube = new YouTubeSource({
		bin,
		downloadsDir: join(options.dataDir, 'downloads'),
		ytdlp,
		deno: fetched || existsSync(deno) ? deno : undefined,
		video: options.videoMode
	});
	return new SongPrep({
		dataDir: options.dataDir,
		stemsDir: options.stemsDir,
		sources: [youtube],
		separator: new ProcessorSeparator({
			bin,
			cacheDir: options.stemsDir,
			modelsDir,
			engine,
			backend: process.env.SONGBIRD_BACKEND,
			remote: options.remote
		}),
		melody: new ProcessorMelody(bin),
		loudness: new ProcessorLoudness(bin),
		lyrics: options.lyrics ?? defaultLyrics(modelsDir, engine),
		envelopes: (dir) => runProcessor(bin, ['envelopes', '--package', dir]),
		beats: (dir) => new ProcessorSongMapper(bin, modelsDir, beatModelSize(process.env.SONGBIRD_BEATS)).beatsFor(dir),
		videoMode: options.videoMode,
		settings: options.settings,
		downloadUrl: options.downloadUrl,
		dropDownload: options.dropDownload,
		onChange: options.onChange,
		onPlayable: options.onPlayable,
		ready: options.ready,
		onFailed: options.onFailed,
		log: (message, detail) => console.error(`[prep] ${message}`, detail ?? '')
	});
}

/** Words from LRCLIB, timed on this machine against the vocal stem by songbird-lyrics. */
function defaultLyrics(modelsDir: string, engine: string | undefined): LyricsStep {
	const bin = findTool('SONGBIRD_LYRICS', ['songbird-lyrics']);
	return (song, packageDir) =>
		lyricsFor(song, packageDir, { bin, modelsDir, engine, backend: process.env.SONGBIRD_BACKEND });
}
