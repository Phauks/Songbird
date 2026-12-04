/**
 * Which song files stay on disk, and when they go.
 *
 * A prepared song is mostly its seven stems: Ogg Opus from the rented GPU at the stem bitrate,
 * 128 kbps by default (gpu-jobs.ts DEFAULT_KBPS, processor/src/opus_out.rs), so 16,000 bytes a
 * second each and about 27 MB a song for 4 minutes (docs/storage.md). Songs prepared on the
 * host's own computer before total rental had 32-bit float WAV stems, about 22 times bigger;
 * those are measured from the disk like any other song. Trevor (2026-12-03): songs go at the
 * end of the night by default, and a small Songbird Box may need a size limit. Every choice here
 * is a host setting.
 *
 * The room server scans the disk (box/storage.ts) and asks these rules what to clear; clearing
 * removes a song's big files (stems, download, music video) and, unless the host turned it off,
 * keeps its small files (lyric timings, melody, even volume, visuals), so singing it again only
 * needs the download and vocal removal again.
 */
import { AUTO_RECAP_MS } from '../songs/library.ts';
import { DEFAULT_KBPS } from './gpu-jobs.ts';

/** When a song's big files go. */
export type KeepUntil =
	/** At the end of the night: when the recap shows, or at start after a quiet hour (default). */
	| 'night'
	/** As soon as the song leaves the stage, unless it is queued again. */
	| 'sung'
	/** Only when the size limit needs room, oldest first. */
	| 'limit';

export interface StorageSettings {
	keepUntil: KeepUntil;
	/** Keep favorites' files. They also stay while "Get favorites ready ahead" is on. */
	keepFavorites: boolean;
	/** Most gigabytes song files may use, oldest out first; null for no limit. Applies in every mode. */
	limitGB: number | null;
	/** Keep a cleared song's small files (a few hundred KB), so singing it again skips that work. */
	keepTimings: boolean;
	/** Delete the downloaded recording once its stems exist. Never when vocal removal is off. */
	dropDownload: boolean;
}

export const DEFAULT_STORAGE_SETTINGS: StorageSettings = {
	keepUntil: 'night',
	keepFavorites: false,
	limitGB: null,
	keepTimings: true,
	dropDownload: true
};

const KEEP_UNTIL: readonly KeepUntil[] = ['night', 'sung', 'limit'];
/** Smallest limit the host can set: room for about thirty-five 4-minute songs with 128 kbps stems. */
export const MIN_LIMIT_GB = 1;
export const MAX_LIMIT_GB = 10_000;

/** Checks a settings change from the host; unknown keys are dropped, a bad value refuses all. */
export function parseStorageSettings(value: unknown): Partial<StorageSettings> | null {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<StorageSettings> = {};
	if ('keepUntil' in input) {
		if (!KEEP_UNTIL.includes(input.keepUntil as KeepUntil)) return null;
		out.keepUntil = input.keepUntil as KeepUntil;
	}
	for (const key of ['keepFavorites', 'keepTimings', 'dropDownload'] as const)
		if (key in input) {
			if (typeof input[key] !== 'boolean') return null;
			out[key] = input[key] as boolean;
		}
	if ('limitGB' in input) {
		const limit = input.limitGB;
		if (limit === null) out.limitGB = null;
		else if (typeof limit === 'number' && Number.isFinite(limit) && limit >= MIN_LIMIT_GB && limit <= MAX_LIMIT_GB)
			out.limitGB = limit;
		else return null;
	}
	return out;
}

/** One recording's files on disk, shared by every song id that points at it. */
export interface StoredSong {
	/** Stable name for this group of files (box/storage.ts uses the package or download path). */
	key: string;
	/** Song ids that use these files; empty when no song is known to use them. */
	songIds: string[];
	/** Bytes of the big files: stems, download and music video. */
	bytes: number;
	/** Last time the song was prepared or sung, in ms. */
	lastUsed: number;
}

/** What must stay. */
export interface Keepers {
	/** Songs on stage, queued, or being prepared now. Never cleared. */
	tonight: ReadonlySet<string>;
	/** Song ids of liked songs. */
	favorites: ReadonlySet<string>;
}

/** Why the room server is asking. */
export type CleanupMoment =
	| { kind: 'night-over' }
	| { kind: 'sung'; songIds: readonly string[] }
	/** The host's "Delete songs now": every song not kept, whatever the mode. */
	| { kind: 'now' }
	/** After a song is prepared, at start, or when settings change: only the size limit. */
	| { kind: 'check' };

const GB = 1_000_000_000;

function keptFavorite(song: StoredSong, settings: StorageSettings, keepers: Keepers): boolean {
	return settings.keepFavorites && song.songIds.some((id) => keepers.favorites.has(id));
}

function forTonight(song: StoredSong, keepers: Keepers): boolean {
	return song.songIds.some((id) => keepers.tonight.has(id));
}

/**
 * The keys of the stored songs whose big files should go now. Songs for tonight always stay.
 * Over the size limit, the oldest go first: songs nobody kept, then kept favorites.
 */
export function songsToClear(
	stored: readonly StoredSong[],
	settings: StorageSettings,
	keepers: Keepers,
	moment: CleanupMoment
): string[] {
	const clear = new Set<string>();
	const free = (song: StoredSong) => !forTonight(song, keepers) && !keptFavorite(song, settings, keepers);

	if ((moment.kind === 'night-over' && settings.keepUntil !== 'limit') || moment.kind === 'now')
		for (const song of stored) if (free(song)) clear.add(song.key);
	if (moment.kind === 'sung' && settings.keepUntil === 'sung') {
		const sung = new Set(moment.songIds);
		for (const song of stored) if (free(song) && song.songIds.some((id) => sung.has(id))) clear.add(song.key);
	}

	if (settings.limitGB !== null) {
		const limit = settings.limitGB * GB;
		let used = stored.reduce((sum, song) => sum + (clear.has(song.key) ? 0 : song.bytes), 0);
		const oldestFirst = (a: StoredSong, b: StoredSong) => a.lastUsed - b.lastUsed || a.key.localeCompare(b.key);
		const rest = stored.filter((song) => !clear.has(song.key) && !forTonight(song, keepers));
		const order = [
			...rest.filter((song) => !keptFavorite(song, settings, keepers)).sort(oldestFirst),
			...rest.filter((song) => keptFavorite(song, settings, keepers)).sort(oldestFirst)
		];
		for (const song of order) {
			if (used <= limit) break;
			clear.add(song.key);
			used -= song.bytes;
		}
	}
	return stored.filter((song) => clear.has(song.key)).map((song) => song.key);
}

/** Bytes a second of one Opus stem at `kbps` (the worker encodes each stem at that bitrate). */
export function stemBytesPerSecond(kbps: number = DEFAULT_KBPS): number {
	return (kbps * 1000) / 8;
}
/** YouTube's AAC audio is about 128 kbps (itag 140, community format lists). */
export const DOWNLOAD_BYTES_PER_SECOND = 128_000 / 8;
/** Our own rough figure for a 1080p H.264 music video, about 3 Mbps. */
export const VIDEO_BYTES_PER_SECOND = 3_000_000 / 8;

/**
 * Stems in a prepared song: the karaoke model's lead vocals plus HT-Demucs 6-stem's six parts, its
 * vocals being the backing vocals (processor/engine.toml). Six when the host turns backing vocals off.
 */
export const STEM_COUNT = 7;

/** About how many bytes one song will take once prepared. */
export function songBytesEstimate(
	seconds: number,
	options: { stems?: number; kbps?: number; download?: boolean; video?: boolean } = {}
): number {
	const { stems = STEM_COUNT, kbps = DEFAULT_KBPS, download = false, video = false } = options;
	const perSecond =
		stems * stemBytesPerSecond(kbps) + (download ? DOWNLOAD_BYTES_PER_SECOND : 0) + (video ? VIDEO_BYTES_PER_SECOND : 0);
	return Math.round(Math.max(0, seconds) * perSecond);
}

/**
 * Whether favorites may be got ready ahead now: only with room for the next one under the
 * size limit, so getting favorites ready never pushes out other favorites in a loop.
 */
export function roomForAhead(usedBytes: number, nextBytes: number, settings: StorageSettings): boolean {
	return settings.limitGB === null || usedBytes + nextBytes <= settings.limitGB * GB;
}

/** Whether to delete the download as soon as its stems exist. */
export function dropDownloadNow(settings: StorageSettings, separation: boolean): boolean {
	return settings.dropDownload && separation;
}

/**
 * At start: whether the last night is over, so end-of-night clearing runs even if the app was
 * closed before the recap. Over when nothing is on stage or queued and the last song was sung
 * at least AUTO_RECAP_MS ago (the same quiet hour that shows the recap by itself).
 */
export function nightIsOver(lastSungAt: number | null, roomBusy: boolean, now: number): boolean {
	if (roomBusy) return false;
	return lastSungAt === null || now - lastSungAt >= AUTO_RECAP_MS;
}

export interface StorageUsage {
	bytes: number;
	songs: number;
	limitBytes: number | null;
}

/** Totals for the host's screen. */
export function storageUsage(stored: readonly StoredSong[], settings: StorageSettings): StorageUsage {
	return {
		bytes: stored.reduce((sum, song) => sum + song.bytes, 0),
		songs: stored.filter((song) => song.bytes > 0).length,
		limitBytes: settings.limitGB === null ? null : settings.limitGB * GB
	};
}

/**
 * The limit the host's "Size limit" switch starts at: room for about 500 four-minute songs with
 * 128 kbps stems, or about 75 with music videos (our own arithmetic from songBytesEstimate).
 */
export const DEFAULT_LIMIT_GB = 8;

/** The limit one step down or up from `gb`: 1 GB steps to 10, 5 GB to 50, then 10 GB. */
export function stepLimit(gb: number, direction: -1 | 1): number {
	const step = (value: number) => (value < 10 ? 1 : value < 50 ? 5 : 10);
	const next = direction > 0 ? gb + step(gb) : gb - step(gb - 1);
	const rounded = Math.round(next / step(next)) * step(next);
	return Math.min(MAX_LIMIT_GB, Math.max(MIN_LIMIT_GB, rounded));
}

/** About how many four-minute songs fit in `gb`, for the host's screen. */
export function songsThatFit(gb: number, settings: Pick<StorageSettings, 'dropDownload'>): number {
	return Math.floor((gb * GB) / songBytesEstimate(240, { download: !settings.dropDownload }));
}

/** What a group of files is to the host, for the disk meter. */
export type StoredKind = 'tonight' | 'favorite' | 'other';

export function storedKind(song: StoredSong, settings: StorageSettings, keepers: Keepers): StoredKind {
	if (forTonight(song, keepers)) return 'tonight';
	if (song.songIds.some((id) => keepers.favorites.has(id))) return 'favorite';
	return 'other';
}

/** What the host's Songs on disk card shows (GET /api/storage). */
export interface StorageReport {
	settings: StorageSettings;
	usage: StorageUsage;
	/** Each song's bytes and kind, oldest first, for the meter. */
	songs: { bytes: number; kind: StoredKind }[];
	/** What "Delete songs now" would delete. */
	clearNow: { songs: number; bytes: number };
	/** Free space on the disk holding the song files, or null when unknown. */
	freeBytes: number | null;
}

export function storageReport(
	stored: readonly StoredSong[],
	settings: StorageSettings,
	keepers: Keepers,
	freeBytes: number | null
): StorageReport {
	const now = new Set(songsToClear(stored, settings, keepers, { kind: 'now' }));
	const gone = stored.filter((song) => now.has(song.key));
	return {
		settings,
		usage: storageUsage(stored, settings),
		songs: [...stored]
			.sort((a, b) => a.lastUsed - b.lastUsed || a.key.localeCompare(b.key))
			.map((song) => ({ bytes: song.bytes, kind: storedKind(song, settings, keepers) })),
		clearNow: { songs: gone.length, bytes: gone.reduce((sum, song) => sum + song.bytes, 0) },
		freeBytes
	};
}
