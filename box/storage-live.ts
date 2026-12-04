/**
 * What song files stay on disk while the server runs (rules in src/lib/core/prep/storage.ts, files in
 * box/storage.ts, docs/storage.md). Clears songs when the night is over, after a song is sung, or
 * when the size limit needs room, and answers the admin's storage card:
 *
 *   GET  /api/storage         host only: the settings, how much the songs use, and free space
 *   POST /api/storage         host only: changes the settings, kept in <data>/storage-settings.json
 *   POST /api/storage/clear   host only: clears what may go now (the Songs on disk card)
 */
import { mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { songsToPrepare } from '../src/lib/core/prep/prep.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import {
	DEFAULT_STORAGE_SETTINGS,
	parseStorageSettings,
	roomForAhead,
	songBytesEstimate,
	songsToClear,
	storageReport,
	storageUsage,
	type CleanupMoment,
	type Keepers,
	type StorageReport,
	type StorageSettings
} from '../src/lib/core/prep/storage.ts';
import { errorText, hostOnly, type Handler, type ServerConfig } from './config.ts';
import type { LiveLibrary } from './library-live.ts';
import type { LiveRoom } from './live-room.ts';
import type { Log } from './log.ts';
import type { SongPrep } from './prep.ts';
import { SongStorage } from './storage.ts';

export interface LiveStorageOptions {
	config: ServerConfig;
	live: LiveRoom;
	log: Log;
	isHost: (request: Request) => boolean;
}

export class LiveStorage {
	/** What songs keep on disk and when they go (Trevor, 2026-12-03: gone at the end of the night by default). */
	settings: StorageSettings;
	private readonly file: string;
	private readonly files: SongStorage;
	private prep: SongPrep | null = null;
	private library: LiveLibrary | null = null;
	private timer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly options: LiveStorageOptions) {
		const { config, live } = options;
		this.file = join(config.dataDir, 'storage-settings.json');
		this.settings = loadStorageSettings(this.file);
		this.files = new SongStorage({
			dataDir: config.dataDir,
			stemsDir: config.stemsDir,
			downloadsDir: config.downloadsDir,
			knownSongIds: () => [
				...Object.values(this.library?.library.songs ?? {}).map((song) => song.catalogId),
				...[live.room.nowPlaying, ...live.room.queue, ...live.room.history].flatMap((entry) => (entry ? [entry.song.id] : []))
			],
			lastSung: (songId) => this.lastSungAt().get(songId),
			downloadUsers: (ref) =>
				(this.prep?.all() ?? []).filter((status) => status.source?.ref === ref).map((status) => status.songId),
			log: (message, detail) => console.error(`[storage] ${message}`, detail ?? '')
		});
	}

	/** Song prep and the library exist after storage (they ask it about the size limit). */
	connect(prep: SongPrep, library: LiveLibrary) {
		this.prep = prep;
		this.library = library;
	}

	/**
	 * Under a size limit, getting favorites ready ahead only runs while the next one fits, so it
	 * never pushes other favorites out in a loop (src/lib/core/prep/storage.ts roomForAhead).
	 */
	roomForAhead(wanted: Song[]): boolean {
		if (!wanted.length || this.settings.limitGB === null) return true;
		const used = storageUsage(this.files.scan(), this.settings).bytes;
		const next = songBytesEstimate(wanted[0].duration, {
			download: !this.settings.dropDownload,
			video: this.options.live.room.display.video
		});
		return roomForAhead(used, next, this.settings);
	}

	/** When each song id was last sung, from the library's nights. */
	lastSungAt(): Map<string, number> {
		const out = new Map<string, number>();
		const library = this.library?.library;
		if (!library) return out;
		for (const night of library.nights)
			for (const sung of night.sung) {
				const id = library.songs[sung.key]?.catalogId;
				if (id && sung.at > (out.get(id) ?? 0)) out.set(id, sung.at);
			}
		return out;
	}

	/** Clears the song files the storage rules say should go now (src/lib/core/prep/storage.ts). */
	tidy(moment: CleanupMoment) {
		const { prep, library } = this;
		if (!prep || !library) return;
		try {
			const found = this.files.scan();
			const keys = new Set(songsToClear(found, this.settings, this.keepers(prep, library), moment));
			const cleared = found.filter((group) => keys.has(group.key));
			for (const group of cleared) this.files.clear(group, this.settings.keepTimings);
			if (!cleared.length) return;
			prep.forget(cleared.flatMap((group) => group.songIds));
			library.announceIfFavoritesReady();
			library.prepareFavoritesAhead();
		} catch (error) {
			this.options.log.warn('storage', `Clearing song files failed: ${errorText(error)}`);
		}
	}

	/** Songs become ready one after another; one size check after a batch of them. */
	tidySoon() {
		if (this.settings.limitGB === null) return;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.tidy({ kind: 'check' }), 2000);
	}

	/** At start: work left by a stop part way. */
	clearLeftovers(now: number) {
		this.files.clearLeftovers(now);
	}

	/** What the host's Songs on disk card shows. */
	report(): StorageReport {
		let free: number | null = null;
		try {
			mkdirSync(this.options.config.stemsDir, { recursive: true });
			const disk = statfsSync(this.options.config.stemsDir);
			free = disk.bavail * disk.bsize;
		} catch {
			// Unknown on this system; the card leaves the line out.
		}
		const { prep, library } = this;
		const keepers: Keepers =
			prep && library ? this.keepers(prep, library) : { tonight: new Set(), favorites: new Set(), prepareAhead: false };
		return storageReport(this.files.scan(), this.settings, keepers, free);
	}

	readonly handle: Handler = async (request, url) => {
		if (url.pathname === '/api/storage/clear' && request.method === 'POST') {
			if (!this.options.isHost(request)) return hostOnly();
			this.tidy({ kind: 'now' });
			return Response.json(this.report());
		}
		if (url.pathname !== '/api/storage') return null;
		if (!this.options.isHost(request)) return hostOnly();
		if (request.method === 'POST') {
			const change = parseStorageSettings(await request.json().catch(() => null));
			if (!change) return new Response('Bad settings', { status: 400 });
			this.settings = { ...this.settings, ...change };
			mkdirSync(this.options.config.dataDir, { recursive: true });
			writeFileSync(this.file, JSON.stringify(this.settings));
			this.tidy({ kind: 'check' });
			this.library?.prepareFavoritesAhead();
		} else if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
		return Response.json(this.report());
	};

	private keepers(prep: SongPrep, library: LiveLibrary): Keepers {
		const room = this.options.live.room;
		const tonight = new Set(songsToPrepare(room).map((song) => song.id));
		for (const id of prep.working) tonight.add(id);
		const lib = library.library;
		const favorites = new Set(lib.favorites.flatMap((favorite) => (lib.songs[favorite.key] ? [lib.songs[favorite.key].catalogId] : [])));
		return { tonight, favorites, prepareAhead: lib.prepareAhead };
	}
}

function loadStorageSettings(file: string): StorageSettings {
	try {
		return { ...DEFAULT_STORAGE_SETTINGS, ...parseStorageSettings(JSON.parse(readFileSync(file, 'utf8'))) };
	} catch {
		return { ...DEFAULT_STORAGE_SETTINGS };
	}
}
