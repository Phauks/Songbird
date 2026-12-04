/**
 * The helper programs the desktop app fetches into its data folder on first run: yt-dlp, Deno
 * and audio.cpp, plus the separation and word-timing models (docs/releasing.md). The download
 * and hash checks are in Rust (`songbird-processor tools install`, processor/src/tools.rs);
 * this file runs them and knows where they end up.
 *
 * yt-dlp follows its nightly channel and updates itself (`tools update-ytdlp`) when the host
 * presses "Update downloader", and by itself after a download fails in a way an update fixes,
 * unless the host turns that off (Trevor, 2026-12-03, approved Updates mockup).
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runProcessor } from './separator.ts';

const EXE = process.platform === 'win32' ? '.exe' : '';

/** Where each program lives inside the tools folder (the same layout as processor/src/tools.rs). */
export function toolPaths(toolsDir: string) {
	return {
		ytdlp: join(toolsDir, 'yt-dlp', `yt-dlp${EXE}`),
		deno: join(toolsDir, 'deno', `deno${EXE}`),
		audiocpp: join(toolsDir, 'audio.cpp', `audiocpp_cli${EXE}`)
	};
}

export interface ToolProgress {
	tool: string;
	bytes: number;
	total: number | null;
}

/** Downloads whatever is missing (hash-checked), then the models. Safe to run every start. */
export async function installTools(
	options: { processor: string; lyrics: string; toolsDir: string; modelsDir: string },
	onProgress?: (progress: ToolProgress) => void
): Promise<void> {
	const forward = (event: Record<string, unknown>) => {
		if (event.stage === 'download')
			onProgress?.({
				tool: String(event.tool ?? event.model ?? ''),
				bytes: Number(event.bytes ?? 0),
				total: typeof event.total === 'number' ? event.total : null
			});
	};
	await runProcessor(options.processor, ['tools', 'install', '--dir', options.toolsDir], forward);
	await runProcessor(options.processor, ['install', '--models-dir', options.modelsDir], forward);
	await runProcessor(options.lyrics, ['install', '--models-dir', options.modelsDir], forward);
}

/** Updates yt-dlp to the newest nightly build; answers the version it has now. */
export async function updateDownloader(processor: string, toolsDir: string): Promise<{ version: string; changed: boolean }> {
	const done = (await runProcessor(processor, ['tools', 'update-ytdlp', '--dir', toolsDir])) as unknown as {
		after: string;
		changed: boolean;
	};
	return { version: done.after, changed: done.changed };
}

/** The host's downloader setting, kept in the data folder. */
export interface ToolSettings {
	/** "Update the downloader by itself when YouTube downloads stop working", on to start. */
	autoUpdateDownloader: boolean;
}

export const DEFAULT_TOOL_SETTINGS: ToolSettings = { autoUpdateDownloader: true };

export function loadToolSettings(file: string): ToolSettings {
	try {
		if (!existsSync(file)) return DEFAULT_TOOL_SETTINGS;
		const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<ToolSettings>;
		return { ...DEFAULT_TOOL_SETTINGS, ...(typeof saved.autoUpdateDownloader === 'boolean' ? { autoUpdateDownloader: saved.autoUpdateDownloader } : {}) };
	} catch {
		return DEFAULT_TOOL_SETTINGS;
	}
}

export function saveToolSettings(file: string, settings: ToolSettings): void {
	mkdirSync(dirname(file), { recursive: true });
	const temp = `${file}.tmp`;
	writeFileSync(temp, JSON.stringify(settings, null, '\t'));
	renameSync(temp, file);
}
