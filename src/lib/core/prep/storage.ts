/**
 * Which song files stay, and when they go.
 *
 * A prepared song is mostly its seven stems: Ogg Opus from the rented GPU at the stem bitrate,
 * 128 kbps by default (gpu-jobs.ts DEFAULT_KBPS, processor/src/opus_out.rs), so 16,000 bytes a
 * second each and about 27 MB a song for 4 minutes (docs/storage.md). Trevor (2026-12-03): songs
 * go at the end of the night by default.
 *
 * The room (relay/src/prep.ts) asks these rules what to clear; clearing removes a song's big
 * files (stems, download, music video) and, unless turned off, keeps its small files (lyric
 * timings, melody, even volume, visuals), so singing it again only needs the download and vocal
 * removal again.
 */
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

/** One recording's files on disk, shared by every song id that points at it. */
export interface StoredSong {
	/** Stable name for this group of files (the room uses the song id, relay/src/prep.ts). */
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
