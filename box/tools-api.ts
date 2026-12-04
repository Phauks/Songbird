/**
 * The desktop app's helper programs (box/tools.ts, docs/releasing.md): yt-dlp, Deno and
 * audio.cpp, plus the models, fetched hash-checked into the data folder on first run. Song prep
 * waits for them. Also keeps the song downloader current (Trevor, 2026-12-03, approved Updates
 * mockup):
 *
 *   GET  /api/tools    the downloader's version and the host's setting
 *   POST /api/tools    {"autoUpdateDownloader": true | false}
 *
 * On a Box or in development (SONGBIRD_YTDLP set) the programs are the host's own, and this only
 * answers /api/tools.
 */
import { autoUpdateDue, outdatedFailures } from '../src/lib/core/updates/downloader.ts';
import { classifyToolFailure } from '../src/lib/core/errors/problems.ts';
import { errorText, hostOnly, type Handler, type ServerConfig } from './config.ts';
import { toolVersion } from './help-api.ts';
import type { LiveRoom } from './live-room.ts';
import type { Log } from './log.ts';
import { findTool } from './prep-setup.ts';
import { installTools, loadToolSettings, saveToolSettings, updateDownloader, type ToolSettings } from './tools.ts';

export interface DesktopToolsOptions {
	config: ServerConfig;
	live: LiveRoom;
	log: Log;
	isHost: (request: Request) => boolean;
}

export class DesktopTools {
	readonly managed: boolean;
	/** Song prep waits on this until the programs are there; a failed fetch keeps it waiting. */
	readonly ready: Promise<void> | undefined;
	/** Tries songs again once the downloader is new; set by the server once prep exists. */
	retrySong: ((songId: string) => void) | null = null;
	#settings: ToolSettings;
	#done: () => void = () => {};
	#fetching = false;
	/** When the last automatic downloader update ran, so it never repeats in a loop. */
	#lastAutoUpdate: number | null = null;
	#autoUpdating = false;
	#processor: string;

	constructor(private readonly options: DesktopToolsOptions) {
		const { config } = options;
		this.managed = config.tools.managed;
		this.#settings = loadToolSettings(config.tools.settingsFile);
		this.#processor = findTool('SONGBIRD_PROCESSOR', ['songbird-processor']);
		this.ready = this.managed ? new Promise<void>((resolve) => (this.#done = resolve)) : undefined;
	}

	/** Updates yt-dlp to the newest nightly; null when the programs are not the app's own. */
	get update(): (() => Promise<string>) | null {
		if (!this.managed) return null;
		return async () => (await updateDownloader(this.#processor, this.options.config.tools.dir)).version;
	}

	/** Downloads whatever is missing. Safe to call again after a failure (the Retry button). */
	fetch = async (): Promise<void> => {
		if (!this.managed || this.#fetching) return;
		const { config, live, log } = this.options;
		this.#fetching = true;
		try {
			await installTools({
				processor: this.#processor,
				lyrics: findTool('SONGBIRD_LYRICS', ['songbird-lyrics']),
				toolsDir: config.tools.dir,
				modelsDir: config.modelsDir
			});
			log.info('tools', 'Helper programs and models are ready.');
			live.clearProblems({ code: 'tools-missing' });
			this.#done();
		} catch (error) {
			const detail = errorText(error);
			live.report(classifyToolFailure('processor', 1, detail) === 'disk-full' ? 'disk-full' : 'tools-missing', 'tools', { detail });
		} finally {
			this.#fetching = false;
		}
	};

	/**
	 * "Update the downloader by itself when YouTube downloads stop working", then try those songs
	 * again (src/lib/core/updates/downloader.ts). Called whenever song prep changes.
	 */
	async afterPrep(songs: Parameters<typeof outdatedFailures>[0]): Promise<void> {
		const run = this.update;
		if (!run || this.#autoUpdating) return;
		const failed = outdatedFailures(songs);
		if (!autoUpdateDue(this.#settings.autoUpdateDownloader, failed.length, this.#lastAutoUpdate, Date.now())) return;
		const { live, log } = this.options;
		this.#autoUpdating = true;
		this.#lastAutoUpdate = Date.now();
		try {
			const version = await run();
			log.info('yt-dlp', `Updated the downloader by itself to ${version} after a download failed.`);
			live.clearProblems({ code: 'ytdlp-outdated' });
			for (const songId of failed) this.retrySong?.(songId);
		} catch (error) {
			const detail = errorText(error);
			live.report(classifyToolFailure('yt-dlp', 1, detail), 'yt-dlp', { detail: `Update failed: ${detail}` });
		} finally {
			this.#autoUpdating = false;
		}
	}

	handle: Handler = async (request, url) => {
		if (url.pathname !== '/api/tools') return null;
		if (!this.options.isHost(request)) return hostOnly();
		if (request.method === 'POST') {
			const body = (await request.json().catch(() => ({}))) as Partial<ToolSettings>;
			if (typeof body.autoUpdateDownloader === 'boolean') {
				this.#settings = { ...this.#settings, autoUpdateDownloader: body.autoUpdateDownloader };
				saveToolSettings(this.options.config.tools.settingsFile, this.#settings);
			}
		}
		return Response.json({
			managed: this.managed,
			canUpdate: this.managed,
			downloader: toolVersion(this.options.config.tools.ytdlp, ['--version']),
			settings: this.#settings
		});
	};
}
