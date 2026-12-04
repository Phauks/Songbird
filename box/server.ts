/**
 * The Songbird room server. The desktop app (src-tauri) starts it in the background and opens
 * its own windows on it; on a Songbird Box it runs on its own. It serves the built pages, runs
 * the room with the shared rules (src/lib/core/hub.ts) and lets phones on the Wi-Fi join.
 *
 *   bun run build && bun run box
 *
 * It prints the stage and admin addresses (with the host key) and the address phones use.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { arch, cpus, networkInterfaces, platform, release, totalmem } from 'node:os';
import { join, normalize } from 'node:path';
import { admit, handleSocketText, isHostKey, type Admission, type Peer } from '../src/lib/core/hub.ts';
import { firstWorking } from '../src/lib/core/catalog.ts';
import { demoCatalog } from '../src/lib/core/demo-catalog.ts';
import type { CatalogProvider, RemoteAccess } from '../src/lib/core/ports.ts';
import { isRoomCode, newRoomCode, type ServerMessage } from '../src/lib/core/protocol.ts';
import { songSecondsAt, upgradeRoom, type RoomState } from '../src/lib/core/queue.ts';
import { APP_VERSION, PROTOCOL_VERSION, type VersionInfo } from '../src/lib/core/version.ts';
import { DeezerCatalog } from './catalog-deezer.ts';
import { MusicBrainzCatalog } from './catalog-musicbrainz.ts';
import { NamedTunnel, QuickTunnel, tunnelSettings } from './remote-access.ts';
import { firstThatOpens } from '../src/lib/core/remote.ts';
import { isFixedAddress, onFixedAddress } from '../src/lib/core/install.ts';
import { demoMelody } from '../src/lib/core/demo-melody.ts';
import { finalScore, LiveScoring } from '../src/lib/core/live-score.ts';
import { parseMelody, type Melody } from '../src/lib/core/melody.ts';
import { parseTimedLyrics } from '../src/lib/core/lyrics.ts';
import type { Song } from '../src/lib/core/songs.ts';
import { ProcessorMelody } from './melody.ts';
import { linesFromLyrics, linesFromNotes, parseSongMap, plainMap, songMapOf, type SongMap } from '../src/lib/core/trim.ts';
import { readBeats } from './beats.ts';
import { demoLyrics, isDemoSong } from '../src/lib/core/demo-stage.ts';
import { withPlan } from '../src/lib/core/room.ts';
import { packageDirFor } from './song-packages.ts';
import { StageApi } from './stage-api.ts';
import { PartsApi } from './parts-api.ts';
import { Pictures } from './pictures.ts';
import { GuestPhotos } from './photos.ts';
import { FactStore } from './facts.ts';
import { handleFacts, prefetchFacts } from './facts-api.ts';
import {
	applyLibraryMessage,
	libraryView,
	parseLibraryMessage,
	recordChange,
	songsThatLeftStage,
	songsToPrepare as favoritesToPrepare,
	updateRecap,
	type Library,
	type LibraryMessage
} from '../src/lib/core/library.ts';
import { JsonLibraryStore } from './library-store.ts';
import { SongStorage } from './storage.ts';
import {
	type CleanupMoment,
	DEFAULT_STORAGE_SETTINGS,
	dropDownloadNow,
	type Keepers,
	nightIsOver,
	parseStorageSettings,
	roomForAhead,
	songBytesEstimate,
	songsToClear,
	type StorageReport,
	storageReport,
	type StorageSettings,
	storageUsage
} from '../src/lib/core/storage.ts';
import { Log } from './log.ts';
import { RoomFile } from './room-file.ts';
import { afterTunnelTry, newTunnelWatch, resumeAfterCrash, tunnelStep, tunnelWantedAtStart } from '../src/lib/core/recovery.ts';
import {
	addProblem,
	classifyToolFailure,
	clearProblems,
	describe,
	forAudience,
	retryTarget,
	type Audience,
	type Problem,
	type ProblemCode
} from '../src/lib/core/problems.ts';
import type { HelpAction } from '../src/lib/core/help.ts';
import { summarizeRoom, type DiagnosticsBundle } from '../src/lib/core/diagnostics.ts';
import { createPrep, findTool } from './prep-setup.ts';
import { installTools, loadToolSettings, saveToolSettings, toolPaths, updateDownloader, type ToolSettings } from './tools.ts';
import { autoUpdateDue, outdatedFailures } from '../src/lib/core/downloader.ts';
import {
	applyPrepToPlayback,
	DEFAULT_PREP_SETTINGS,
	parsePrepSettings,
	songsToPrepare,
	withRecordingLength,
	type PrepSettings
} from '../src/lib/core/prep.ts';
import { basename } from 'node:path';
import { Suggestions } from './suggestions.ts';
import { parseSuggestMessage } from '../src/lib/core/suggest/messages.ts';
import { parseSong } from '../src/lib/core/protocol.ts';

const PORT = Number(process.env.PORT ?? 8080);
const BUILD_DIR = process.env.SONGBIRD_BUILD ?? join(import.meta.dir, '..', 'build');
const DATA_DIR = process.env.SONGBIRD_DATA ?? join(import.meta.dir, '..', '.box-data');
const STEMS_DIR = process.env.SONGBIRD_STEMS ?? join(DATA_DIR, 'stems');
const PREP_SETTINGS_FILE = join(DATA_DIR, 'prep-settings.json');
const STORAGE_SETTINGS_FILE = join(DATA_DIR, 'storage-settings.json');
const DOWNLOADS_DIR = join(DATA_DIR, 'downloads');
/** Downloaded originals, played as they are when vocal removal is off: /api/downloads/<file> */
const DOWNLOAD_PATH = /^\/api\/downloads\/([A-Za-z0-9_-]{11}\.m4a)$/;
const MODE: VersionInfo['mode'] = process.env.SONGBIRD_MODE === 'desktop' ? 'desktop' : 'box';
/** Only the desktop app (or whoever reads this server's output) knows it. */
const HOST_KEY = process.env.SONGBIRD_HOST_KEY || randomBytes(18).toString('base64url');
/** Stem files from the processor: /api/stems/<sha256>/<model>/<file>.wav */
const STEM_PATH = /^\/api\/stems\/([0-9a-f]{64})\/([A-Za-z0-9._-]{1,64})\/([A-Za-z0-9_-]{1,64}\.wav)$/;

/** Song melodies at /api/songs/<song id>/melody. */
const SONG_MELODY = /^\/api\/songs\/([A-Za-z0-9:._%-]{1,200})\/melody$/;
/** Timed lyrics of a prepared song at /api/songs/<song id>/lyrics (lyrics.json in its package). */
const SONG_LYRICS = /^\/api\/songs\/([A-Za-z0-9:._%-]{1,200})\/lyrics$/;
/** Song maps (sung lines, beats, bars) at /api/songs/<song id>/songmap, for skips and count-ins. */
const SONG_MAP = /^\/api\/songs\/([A-Za-z0-9:._%-]{1,200})\/songmap$/;
/** The Rust processor, for making a melody a prepared song does not have yet. */
const PROCESSOR_BIN = process.env.SONGBIRD_PROCESSOR ?? '';

type SocketData = { admission: Admission };

/** Stem loudness and romanized lyrics for the stage (box/stage-api.ts). */
const stageApi = new StageApi({
	dataDir: DATA_DIR,
	stemsDir: STEMS_DIR,
	modelsDir: process.env.SONGBIRD_MODELS ?? join(DATA_DIR, 'models'),
	processor: PROCESSOR_BIN,
	measure: () => prepSettings.visuals
});
/** Song parts for duets and groups, saved per song (box/parts-api.ts). */
const partsApi = new PartsApi({
	dataDir: DATA_DIR,
	stemsDir: STEMS_DIR,
	isHost: (request) => isHost(request),
	changed: () => {
		setRoom({ ...room, partsRev: room.partsRev + 1 });
		void followParts();
	}
});
/** The host's own pictures folder for the stage's pictures look (box/pictures.ts). */
const pictures = new Pictures(DATA_DIR, (request) => isHost(request));
/** Photos guests send for the stage, shown only once the host chooses (box/photos.ts). */
const photos = new GuestPhotos(DATA_DIR, (request) => isHost(request), () => room.display.guestPhotos);

/** The local log (no telemetry): <data>/logs/songbird.log. The host key never reaches it. */
const log = new Log(join(DATA_DIR, 'logs'), [HOST_KEY]);
/**
 * Problems the room has now, newest first, in the shared model (src/lib/core/problems.ts).
 * Kept in memory for diagnostics; screens get them once the admin Problems panel is built.
 */
let problems: Problem[] = [];
/** Sends each screen the problems it may see; set once the server is listening. */
let sendProblems: () => void = () => {};
function report(code: ProblemCode, area: string, extra: Partial<Problem> = {}): Problem {
	const problem: Problem = { id: crypto.randomUUID(), code, at: Date.now(), ...extra };
	problems = addProblem(problems, problem);
	log.problem(problem, area);
	sendProblems();
	return problem;
}

const roomFile = new RoomFile(DATA_DIR);
/** One room per server. It survives a restart or a crash: it is saved after every change. */
let room: RoomState = loadRoom();
function clearAndSend(match: Parameters<typeof clearProblems>[1]) {
	const before = problems.length;
	problems = clearProblems(problems, match);
	if (problems.length !== before) sendProblems();
}
/**
 * "Try again" for a song's problem gets the song ready again. Song prep (box/prep.ts, the "Play
 * queued songs" work) sets this when it starts; until then song retries answer 409.
 */
const songRetry: { run: ((songId: string) => Promise<void>) | null } = { run: null };
/**
 * Updates the downloader (yt-dlp) from Help. Song prep sets this too, since it owns yt-dlp; until
 * then Help does not offer the button.
 */
const downloaderUpdate: { run: (() => Promise<string>) | null } = { run: null };
/**
 * Guests joining from anywhere: a named Cloudflare Tunnel when the host has set one up (stable
 * address on their own domain), else a Quick Tunnel (Trevor, 2026-12-03). The token stays in
 * this process; only the public address reaches the screens.
 */
const tunnel = tunnelSettings(DATA_DIR);
/**
 * Keeps "Let guests join from anywhere" up, also after a crash (src/lib/core/recovery.ts). With a
 * named tunnel it opens at start, so home screen icons find the room (src/lib/core/install.ts).
 */
let tunnelWatch = newTunnelWatch(tunnelWantedAtStart(room.join.remote !== null, tunnel !== null), room.join.remote);
let tunnelBusy = false;
const remote: RemoteAccess = tunnel
	? firstThatOpens([new NamedTunnel(tunnel), new QuickTunnel()], (skipped, error) =>
			console.warn(`${skipped.name} did not open, using a Quick Tunnel instead: ${error instanceof Error ? error.message : error}`)
		)
	: new QuickTunnel();
/**
 * Song search: Deezer first (no key needed), then MusicBrainz if Deezer fails (Trevor,
 * 2026-12-03), then the sample list, which keeps the app usable offline. YouTube Music search
 * is still planned. SONGBIRD_CATALOG=demo uses only the sample list; =musicbrainz skips Deezer.
 */
const catalog: CatalogProvider = (() => {
	switch (process.env.SONGBIRD_CATALOG) {
		case 'demo':
			return demoCatalog;
		case 'musicbrainz':
			return firstWorking([new MusicBrainzCatalog(), demoCatalog]);
		default:
			return firstWorking([new DeezerCatalog(), new MusicBrainzCatalog(), demoCatalog]);
	}
})();
/** Song facts, saved per song so they work offline (docs/facts.md). */
const facts = new FactStore(join(DATA_DIR, 'songs'));
/** Favorites and song history, kept between nights in their own file (library.ts). */
const libraryStore = new JsonLibraryStore(join(DATA_DIR, 'library.json'));
let library: Library = await libraryStore.load();
/**
 * Album art for saved songs, looked up again from the catalogue when shown and kept in memory
 * only, so no Deezer art addresses are written to disk (Deezer's developer terms, 27 Oct 2026).
 */
const artCache = new Map<string, string | null>();
let artLookups: Promise<void> = Promise.resolve();
/** Cheers sent during each song on stage, by queue entry id, for history and the night's recap. */
const cheersBySong = new Map<string, number>();
/** Phones connected as guests; the stage and admin windows are not counted. */
let listeners = 0;
/**
 * Gets tonight's songs ready: find the recording, download, separate stems, melody, lyrics
 * (box/prep.ts). The song on stage waits, held, until its stems exist.
 */
let prepSettings: PrepSettings = loadPrepSettings();
/** What songs keep on disk and when they go (src/lib/core/storage.ts, docs/storage.md). */
let storageSettings: StorageSettings = loadStorageSettings();
/**
 * The desktop app's own helper programs (box/tools.ts, docs/releasing.md): yt-dlp, Deno and
 * audio.cpp, plus the models, fetched hash-checked into the data folder on first run. Song prep
 * waits for them. A variable such as SONGBIRD_YTDLP (development, a Box) leaves them alone.
 */
const TOOLS_DIR = join(DATA_DIR, 'tools');
const MANAGED_TOOLS = MODE === 'desktop' && !process.env.SONGBIRD_YTDLP;
const TOOL_SETTINGS_FILE = join(DATA_DIR, 'tool-settings.json');
let toolSettings: ToolSettings = loadToolSettings(TOOL_SETTINGS_FILE);
const TOOL_PROCESSOR = findTool('SONGBIRD_PROCESSOR', ['songbird-processor']);
const YTDLP_BIN = process.env.SONGBIRD_YTDLP || (MANAGED_TOOLS ? toolPaths(TOOLS_DIR).ytdlp : 'yt-dlp');
/** Song prep waits on this until the helper programs are there (a failed fetch keeps it waiting). */
let toolsDone: () => void = () => {};
const toolsReady = MANAGED_TOOLS ? new Promise<void>((resolve) => (toolsDone = resolve)) : undefined;
let fetchingTools = false;
async function fetchTools() {
	if (fetchingTools) return;
	fetchingTools = true;
	try {
		await installTools({
			processor: TOOL_PROCESSOR,
			lyrics: findTool('SONGBIRD_LYRICS', ['songbird-lyrics']),
			toolsDir: TOOLS_DIR,
			modelsDir: process.env.SONGBIRD_MODELS ?? join(DATA_DIR, 'models')
		});
		log.info('tools', 'Helper programs and models are ready.');
		clearAndSend({ code: 'tools-missing' });
		toolsDone();
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		report(classifyToolFailure('processor', 1, detail) === 'disk-full' ? 'disk-full' : 'tools-missing', 'tools', { detail });
	} finally {
		fetchingTools = false;
	}
}
if (MANAGED_TOOLS) void fetchTools();
if (MANAGED_TOOLS) downloaderUpdate.run = async () => (await updateDownloader(TOOL_PROCESSOR, TOOLS_DIR)).version;

/** When the last automatic downloader update ran, so it never repeats in a loop (src/lib/core/downloader.ts). */
let lastAutoUpdate: number | null = null;
let autoUpdating = false;
/** "Update the downloader by itself when YouTube downloads stop working", then try those songs again. */
async function autoUpdateDownloader(songs: readonly { songId: string; step: string; error?: string }[]) {
	const run = downloaderUpdate.run;
	if (!run || autoUpdating) return;
	const failed = outdatedFailures(songs);
	if (!autoUpdateDue(toolSettings.autoUpdateDownloader, failed.length, lastAutoUpdate, Date.now())) return;
	autoUpdating = true;
	lastAutoUpdate = Date.now();
	try {
		const version = await run();
		log.info('yt-dlp', `Updated the downloader by itself to ${version} after a download failed.`);
		clearAndSend({ code: 'ytdlp-outdated' });
		for (const songId of failed) prep.retry(songId);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		report(classifyToolFailure('yt-dlp', 1, detail), 'yt-dlp', { detail: `Update failed: ${detail}` });
	} finally {
		autoUpdating = false;
	}
}

const prep = createPrep({
	dataDir: DATA_DIR,
	stemsDir: STEMS_DIR,
	toolsDir: MANAGED_TOOLS ? TOOLS_DIR : undefined,
	ready: toolsReady,
	settings: () => prepSettings,
	downloadUrl: (path) => {
		const file = basename(path);
		return DOWNLOAD_PATH.test(`/api/downloads/${file}`) ? `/api/downloads/${file}` : null;
	},
	videoMode: () => room.display.video,
	dropDownload: () => dropDownloadNow(storageSettings, prepSettings.separation),
	onChange: (songs) => {
		publish({ type: 'prep', songs });
		void autoUpdateDownloader(songs);
		followPrep();
		refreshPreparedMaps(songs);
		announceIfFavoritesReady();
	},
	onPlayable: (songId, seconds) => {
		const next = withRecordingLength(room, songId, seconds);
		if (next !== room) setRoom(next);
		tidySongsSoon();
	}
});
const songStorage = new SongStorage({
	dataDir: DATA_DIR,
	stemsDir: STEMS_DIR,
	downloadsDir: DOWNLOADS_DIR,
	knownSongIds: () => [
		...Object.values(library.songs).map((song) => song.catalogId),
		...[room.nowPlaying, ...room.queue, ...room.history].flatMap((entry) => (entry ? [entry.song.id] : []))
	],
	lastSung: (songId) => lastSungAt().get(songId),
	downloadUsers: (ref) => prep.all().filter((status) => status.source?.ref === ref).map((status) => status.songId),
	log: (message, detail) => console.error(`[storage] ${message}`, detail ?? '')
});
/** Scoring during the song on stage (src/lib/core/live-score.ts). */
const scoring = new LiveScoring();
/** Melodies already read, by song id (null: the song has none yet). */
const melodies = new Map<string, Promise<Melody | null>>();

/**
 * A song's melody: from its prepared package (making melody.json with the processor if it is
 * missing), or an invented one for the invented demo songs. Null until the song is prepared.
 */
function melodyFor(song: Song): Promise<Melody | null> {
	let found = melodies.get(song.id);
	if (!found) {
		found = (async () => {
			const dir = await packageDirFor(DATA_DIR, STEMS_DIR, song.id);
			if (dir) {
				const file = Bun.file(join(dir, 'melody.json'));
				if (await file.exists()) return parseMelody(await file.json());
				if (PROCESSOR_BIN && prepSettings.melody) return new ProcessorMelody(PROCESSOR_BIN).melodyFor(dir);
			}
			if (/^demo-\d+$/.test(song.id)) return demoMelody(song.id, song.duration);
			return null;
		})().catch((error) => {
			console.error(`No melody for ${song.id}: ${error instanceof Error ? error.message : error}`);
			return null;
		});
		melodies.set(song.id, found);
		// A song prepared later is looked up again.
		found.then((melody) => melody ?? setTimeout(() => melodies.delete(song.id), 30_000));
	}
	return found;
}

/** Song maps already read, by song id; the room rules look them up without waiting. */
const songMaps = new Map<string, SongMap | null>();
const loadingMaps = new Set<string>();

/**
 * A song's map: songmap.json in its package if one was written by hand, else its sung lines (from
 * the timed lyrics, else the melody) joined with its beats and bar starts from beats.json (made by
 * the SongMapper during song prep, box/beats.ts). Without beats, skips use plain fades.
 */
async function loadSongMap(song: Song): Promise<SongMap | null> {
	const dir = await packageDirFor(DATA_DIR, STEMS_DIR, song.id);
	if (dir) {
		const file = Bun.file(join(dir, 'songmap.json'));
		if (await file.exists()) {
			const map = parseSongMap(await file.json());
			if (map) return map;
		}
		const lines = await sungLines(song, dir);
		if (lines) {
			// song.duration is the recording's own length once its stems exist (withRecordingLength).
			return songMapOf(song.duration, lines, await readBeats(dir));
		}
	}
	const melody = await melodyFor(song);
	if (melody) return plainMap(song.duration, linesFromNotes(melody.notes));
	// The invented demo songs have invented lyrics, so skips can be tried before any song is prepared.
	return isDemoSong(song.id) ? plainMap(song.duration, linesFromLyrics(demoLyrics(song.id, song.duration).lines)) : null;
}

/**
 * Sung lines for a prepared song: from the timed lyrics when there are any (the words say exactly
 * when singing starts and stops), else from the melody's notes. Null when it has neither yet.
 */
async function sungLines(song: Song, dir: string) {
	const lyricsFile = Bun.file(join(dir, 'lyrics.json'));
	if (await lyricsFile.exists()) {
		try {
			const lines = linesFromLyrics(parseTimedLyrics(await lyricsFile.json()).lines);
			if (lines.length) return lines;
		} catch (error) {
			console.error(`Bad lyrics for ${song.id}: ${error instanceof Error ? error.message : error}`);
		}
	}
	const melody = await melodyFor(song);
	return melody ? linesFromNotes(melody.notes) : null;
}

/** Songs whose map was read again after their prep finished (beats and lyrics may be new). */
const mapsAfterPrep = new Set<string>();

/** Forgets a song's map once its prep is done, so the next read picks up its beats and lyrics. */
function refreshPreparedMaps(songs: readonly { songId: string; step: string }[]) {
	for (const { songId, step } of songs) {
		if (step !== 'ready' || mapsAfterPrep.has(songId)) continue;
		mapsAfterPrep.add(songId);
		if (songMaps.has(songId)) songMaps.delete(songId);
	}
	followSongMaps();
}

/** Reads the maps of the song on stage and the next few, and plans the song on stage once its map arrives. */
function followSongMaps() {
	const songs = [room.nowPlaying, ...room.queue.slice(0, 3)].filter((entry) => !!entry).map((entry) => entry!.song);
	for (const song of songs) {
		if (songMaps.get(song.id) || loadingMaps.has(song.id)) continue;
		loadingMaps.add(song.id);
		loadSongMap(song)
			.catch((error) => {
				console.error(`No song map for ${song.id}: ${error instanceof Error ? error.message : error}`);
				return null;
			})
			.then((map) => {
				loadingMaps.delete(song.id);
				songMaps.set(song.id, map);
				// A song that started before its map was read gets its plan, if it has not begun yet.
				const playback = room.playback;
				if (map && room.nowPlaying?.song.id === song.id && playback && !playback.plan && songSecondsAt(room, Date.now()) <= 0) {
					room = withPlan(room, { songMap: (id) => songMaps.get(id) ?? null });
					saveRoom();
					announce();
				}
			});
	}
}

/** Points live scoring at the song now on stage, once its melody is read. */
async function followSong() {
	const entry = room.nowPlaying;
	// With the tune finder off (Admin, Pitch and scoring) no melody is read or made.
	if (!entry || !room.scoring.tune) return scoring.setSong(null, null);
	if (scoring.entryId === entry.id) return;
	const melody = await melodyFor(entry.song);
	if (room.nowPlaying?.id === entry.id) scoring.setSong(entry.id, melody);
}

/**
 * Scores each singer of the song on stage on their own lines (duets and groups). Run after any
 * change, since the singers, their parts or the song's lyrics may have changed.
 */
let partsAsked = 0;
async function followParts() {
	const asked = ++partsAsked;
	const ranges = await partsApi.rangesFor(room.nowPlaying).catch(() => () => undefined);
	if (asked === partsAsked) scoring.setRanges(ranges);
}

/** The saved room, or the copy from before the last save, or a fresh room (src/lib/core/recovery.ts). */
function loadRoom(): RoomState {
	const loaded = roomFile.load((text) => {
		const saved = JSON.parse(text);
		return saved && isRoomCode(saved.code) ? upgradeRoom(saved) : null;
	});
	if (loaded.damaged) report('room-reset', 'room', { detail: `The room file could not be read; loaded: ${loaded.from}.` });
	if (!loaded.state) return upgradeRoom({ code: newRoomCode() });
	if (!loaded.uncleanExit) return loaded.state;
	// The desktop app counts its restarts of this server (src-tauri/src/lib.rs).
	const restartedByApp = Number(process.env.SONGBIRD_RESTARTS ?? 0) > 0;
	report(restartedByApp ? 'server-restarted' : 'room-restored', 'room', {
		detail: `The last run did not stop cleanly; loaded: ${loaded.from}.`
	});
	return resumeAfterCrash(loaded.state, Date.now());
}

/** Whether a song's package (stems) is ready, from song preparation (box/prep.ts). */
function isPrepared(song: Song): boolean {
	return prep.isPrepared(song.id);
}

function withArt(song: Song): Song {
	const art = artCache.get(song.id);
	if (art) return { ...song, art };
	if (art === undefined) {
		artCache.set(song.id, null);
		artLookups = artLookups.then(async () => {
			try {
				const found = (await catalog.get(song.id))?.art ?? null;
				artCache.set(song.id, found);
				if (found) announceLibrarySoon();
			} catch {
				artCache.delete(song.id);
			}
		});
	}
	return song;
}

function libraryMessage(): ServerMessage {
	const view = libraryView(library, isPrepared);
	for (const favorite of view.favorites) favorite.song = withArt(favorite.song);
	for (const night of view.nights) for (const sung of night.sung) sung.song = withArt(sung.song);
	return { type: 'library', library: view };
}

/** Which favorites were ready when the screens last heard, so "Ready" updates as songs finish. */
let readyFavorites = '';
function announceIfFavoritesReady() {
	const ready = library.favorites
		.filter((favorite) => library.songs[favorite.key] && prep.isPrepared(library.songs[favorite.key].catalogId))
		.map((favorite) => favorite.key)
		.join(',');
	if (ready === readyFavorites) return;
	readyFavorites = ready;
	announceLibrarySoon();
}

let libraryTimer: ReturnType<typeof setTimeout> | undefined;
/** Art arrives one song at a time; screens get one update for a batch of them. */
function announceLibrarySoon() {
	clearTimeout(libraryTimer);
	libraryTimer = setTimeout(() => server.publish('room', JSON.stringify(libraryMessage())), 300);
}

function changeLibrary(next: Library) {
	if (next === library) return;
	// The recap means the night is over: guest photos are deleted (src/lib/core/photos.ts), and
	// song files go if the host keeps them only for the night (src/lib/core/storage.ts).
	const nightOver = !!next.recap && next.recap !== library.recap;
	if (nightOver) photos.clear();
	library = next;
	if (nightOver) tidySongs({ kind: 'night-over' });
	libraryStore.save(library).catch((error) => {
		const detail = error instanceof Error ? error.message : String(error);
		report(/ENOSPC|space/i.test(detail) ? 'disk-full' : 'unknown', 'library', {
			detail: `Saving favorites and history failed: ${detail}`
		});
	});
	server.publish('room', JSON.stringify(libraryMessage()));
	prepareFavoritesAhead();
	suggestions.changed();
}

/**
 * "Get favorites ready ahead of time": hands favorites that are not prepared yet to song
 * preparation as background work, which runs only while nothing queued for tonight is waiting.
 * With the switch off the list is empty, which also stops any background work.
 */
function prepareFavoritesAhead() {
	const favorites = favoritesToPrepare(library, isPrepared);
	const seen = new Set(favorites.map((song) => song.id));
	// Then songs suggested to someone whose range is not known yet (box/suggestions.ts).
	const wanted = [...favorites, ...suggestions.toPrepare().filter((song) => !seen.has(song.id))];
	// Under a size limit, only while the next favorite fits, so getting favorites ready never
	// pushes other favorites out in a loop (src/lib/core/storage.ts roomForAhead).
	if (wanted.length && storageSettings.limitGB !== null) {
		const used = storageUsage(songStorage.scan(), storageSettings).bytes;
		const next = songBytesEstimate(wanted[0].duration, { download: !storageSettings.dropDownload, video: room.display.video });
		if (!roomForAhead(used, next, storageSettings)) return prep.prepareInBackground([]);
	}
	prep.prepareInBackground(wanted);
}

/** When each song id was last sung, from the library's nights. */
function lastSungAt(): Map<string, number> {
	const out = new Map<string, number>();
	for (const night of library.nights)
		for (const sung of night.sung) {
			const id = library.songs[sung.key]?.catalogId;
			if (id && sung.at > (out.get(id) ?? 0)) out.set(id, sung.at);
		}
	return out;
}

function storageKeepers(): Keepers {
	const tonight = new Set(songsToPrepare(room).map((song) => song.id));
	if (prep.working) tonight.add(prep.working);
	const favorites = new Set(
		library.favorites.flatMap((favorite) => (library.songs[favorite.key] ? [library.songs[favorite.key].catalogId] : []))
	);
	return { tonight, favorites, prepareAhead: library.prepareAhead };
}

/** What the host's Songs on disk card shows. */
function storageNow(): StorageReport {
	let free: number | null = null;
	try {
		mkdirSync(STEMS_DIR, { recursive: true });
		const disk = statfsSync(STEMS_DIR);
		free = disk.bavail * disk.bsize;
	} catch {
		// Unknown on this system; the card leaves the line out.
	}
	return storageReport(songStorage.scan(), storageSettings, storageKeepers(), free);
}

/** Clears the song files the storage rules say should go now (src/lib/core/storage.ts). */
function tidySongs(moment: CleanupMoment) {
	try {
		const found = songStorage.scan();
		const keys = new Set(songsToClear(found, storageSettings, storageKeepers(), moment));
		const cleared = found.filter((group) => keys.has(group.key));
		for (const group of cleared) songStorage.clear(group, storageSettings.keepTimings);
		if (!cleared.length) return;
		prep.forget(cleared.flatMap((group) => group.songIds));
		announceIfFavoritesReady();
		prepareFavoritesAhead();
	} catch (error) {
		log.warn('storage', `Clearing song files failed: ${error instanceof Error ? error.message : String(error)}`);
	}
}

let tidyTimer: ReturnType<typeof setTimeout> | undefined;
/** Songs become ready one after another; one size check after a batch of them. */
function tidySongsSoon() {
	if (storageSettings.limitGB === null) return;
	clearTimeout(tidyTimer);
	tidyTimer = setTimeout(() => tidySongs({ kind: 'check' }), 2000);
}

/**
 * Song suggestions for phones (box/suggestions.ts): learns voices from scored songs and answers
 * each phone's For you lists.
 */
const suggestions = new Suggestions({
	dataDir: DATA_DIR,
	library: () => library,
	room: () => room,
	catalog,
	isPrepared: (song) => prep.isPrepared(song.id) || isDemoSong(song.id),
	readMelody: async (song) => {
		if (isDemoSong(song.id)) return demoMelody(song.id, song.duration);
		const dir = await packageDirFor(DATA_DIR, STEMS_DIR, song.id);
		const file = dir ? Bun.file(join(dir, 'melody.json')) : null;
		return file && (await file.exists()) ? parseMelody(await file.json()) : null;
	},
	prepareChanged: () => prepareFavoritesAhead(),
	prepareNow: (song) => {
		const rest = [...favoritesToPrepare(library, isPrepared), ...suggestions.toPrepare()].filter((other) => other.id !== song.id);
		prep.prepareInBackground([song, ...rest]);
	},
	duetRanges: (song) => partsApi.duetRanges(song),
	publish: (message) => publish(message)
});

function handleLibrary(ws: { send(text: string): unknown }, message: LibraryMessage, peer: Peer) {
	const now = Date.now();
	const outcome = applyLibraryMessage(library, room, message, {
		now,
		newId: () => crypto.randomUUID(),
		role: peer.role,
		sender: peer.name
	});
	if (outcome.kind === 'error') {
		ws.send(JSON.stringify({ type: 'error', message: outcome.message } satisfies ServerMessage));
		return;
	}
	if (outcome.room) {
		room = outcome.room;
		saveRoom();
		announce();
	}
	if (outcome.library) changeLibrary(outcome.library);
}

/** What songs keep on disk (Trevor, 2026-12-03: gone at the end of the night by default). */
function loadStorageSettings(): StorageSettings {
	try {
		return { ...DEFAULT_STORAGE_SETTINGS, ...parseStorageSettings(JSON.parse(readFileSync(STORAGE_SETTINGS_FILE, 'utf8'))) };
	} catch {
		return { ...DEFAULT_STORAGE_SETTINGS };
	}
}

/** Which processing steps run (Trevor, 2026-12-03: every audio step can be switched off). */
function loadPrepSettings(): PrepSettings {
	try {
		return { ...DEFAULT_PREP_SETTINGS, ...parsePrepSettings(JSON.parse(readFileSync(PREP_SETTINGS_FILE, 'utf8'))) };
	} catch {
		return { ...DEFAULT_PREP_SETTINGS };
	}
}

function saveRoom() {
	try {
		roomFile.save(room);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		report(/ENOSPC|space/i.test(detail) ? 'disk-full' : 'unknown', 'room', { detail: `Saving the room failed: ${detail}` });
	}
}

async function serveFile(pathname: string): Promise<Response> {
	if (!existsSync(BUILD_DIR)) return new Response('Run `bun run build` first.', { status: 503 });
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return new Response('Bad path', { status: 400 });
	}
	const safe = normalize(decoded).replace(/^(\.\.[/\\])+/, '');
	const file = Bun.file(join(BUILD_DIR, safe));
	if (safe !== '/' && (await file.exists())) return new Response(file);
	// Single-page app: every other path is the app shell.
	return new Response(Bun.file(join(BUILD_DIR, 'index.html')));
}

/** Whether this request came in on the named tunnel's fixed address (src/lib/core/install.ts). */
function installable(request: Request): boolean {
	const page = {
		host: request.headers.get('host'),
		forwardedHost: request.headers.get('x-forwarded-host'),
		viaTunnel: request.headers.has('cf-ray')
	};
	return onFixedAddress(page, tunnel?.hostname ?? null, isFixedAddress(remote.current(), tunnel?.hostname ?? null));
}

function isHost(request: Request): boolean {
	return isHostKey(request.headers.get('x-songbird-key') ?? '', HOST_KEY);
}

/** Starts on PORT; in the desktop app, falls back to any free port if that one is taken. */
function serve(port: number) {
	return Bun.serve<SocketData>({
		port,
		hostname: '0.0.0.0',
		async fetch(request, server) {
			const url = new URL(request.url);
			if (url.pathname === '/api/socket') {
				if (server.upgrade(request, { data: { admission: admit(url, HOST_KEY) } })) return undefined;
				return new Response('Expected a WebSocket', { status: 426 });
			}
			if (url.pathname === '/api/search') {
				const query = (url.searchParams.get('q') ?? '').slice(0, 100);
				try {
					return Response.json({ songs: await catalog.search(query) });
				} catch (error) {
					report('search-down', 'search', { detail: error instanceof Error ? error.message : String(error) });
					return Response.json({ songs: [], error: 'Song search is not available right now.', code: 'search-down' }, { status: 502 });
				}
			}
			if (url.pathname.startsWith('/api/facts')) return handleFacts(request, url, room, facts, isHost(request));
			if (url.pathname === '/api/version')
				return Response.json({ mode: MODE, app: APP_VERSION, protocol: PROTOCOL_VERSION, install: installable(request) } satisfies VersionInfo);
			// The home screen files are only served on the named tunnel's fixed address, so browsers
			// never offer an icon for a Quick Tunnel or Wi-Fi address that will not work tomorrow.
			if ((url.pathname === '/manifest.webmanifest' || url.pathname === '/service-worker.js') && !installable(request))
				return new Response('Not found', { status: 404 });
			if (url.pathname === '/manifest.webmanifest')
				return new Response(Bun.file(join(BUILD_DIR, 'manifest.webmanifest')), { headers: { 'content-type': 'application/manifest+json' } });
			if (url.pathname === '/service-worker.js')
				// Never cached by the browser, so phones pick up a new app version right away.
				return new Response(Bun.file(join(BUILD_DIR, 'service-worker.js')), {
					headers: { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }
				});
			if (url.pathname === '/api/remote' && request.method === 'POST') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				const { on } = (await request.json().catch(() => ({}))) as { on?: boolean };
				try {
					if (on) {
						const { publicUrl } = await remote.open(`http://localhost:${server.port}`);
						tunnelWatch = newTunnelWatch(true, publicUrl);
					} else {
						tunnelWatch = newTunnelWatch(false);
						await remote.close();
					}
					clearAndSend({ code: 'tunnel-failed' });
				} catch (error) {
					const detail = error instanceof Error ? error.message : String(error);
					const code = classifyToolFailure('cloudflared', 1, detail);
					report(code, 'tunnel', { detail });
					tunnelWatch = newTunnelWatch(false);
					return Response.json({ error: detail, code }, { status: 502 });
				}
				updateJoin();
				return Response.json({ remote: remote.current() });
			}
			if (url.pathname === '/api/prep/retry' && request.method === 'POST') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				const { songId } = (await request.json().catch(() => ({}))) as { songId?: unknown };
				if (typeof songId !== 'string' || !prep.retry(songId)) return new Response('Nothing to retry', { status: 409 });
				return Response.json({ ok: true });
			}
			if (url.pathname === '/api/prep/settings') {
				if (request.method === 'GET') return Response.json(prepSettings);
				if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				const change = parsePrepSettings(await request.json().catch(() => null));
				if (!change) return new Response('Bad settings', { status: 400 });
				prepSettings = { ...prepSettings, ...change };
				mkdirSync(DATA_DIR, { recursive: true });
				writeFileSync(PREP_SETTINGS_FILE, JSON.stringify(prepSettings));
				return Response.json(prepSettings);
			}
			if (url.pathname === '/api/storage') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				if (request.method === 'POST') {
					const change = parseStorageSettings(await request.json().catch(() => null));
					if (!change) return new Response('Bad settings', { status: 400 });
					storageSettings = { ...storageSettings, ...change };
					mkdirSync(DATA_DIR, { recursive: true });
					writeFileSync(STORAGE_SETTINGS_FILE, JSON.stringify(storageSettings));
					tidySongs({ kind: 'check' });
					prepareFavoritesAhead();
				} else if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
				return Response.json(storageNow());
			}
			if (url.pathname === '/api/storage/clear' && request.method === 'POST') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				tidySongs({ kind: 'now' });
				return Response.json(storageNow());
			}
			const download = DOWNLOAD_PATH.exec(url.pathname);
			if (download) {
				const file = Bun.file(join(DOWNLOADS_DIR, download[1]));
				return (await file.exists()) ? new Response(file) : new Response('Not found', { status: 404 });
			}
			const melodyPath = SONG_MELODY.exec(url.pathname);
			if (melodyPath) {
				const id = decodeURIComponent(melodyPath[1]);
				const song = [room.nowPlaying, ...room.queue, ...room.history].find((entry) => entry?.song.id === id)?.song;
				if (!room.scoring.tune) return new Response('Finding the tune is turned off', { status: 404 });
				const melody = song ? await melodyFor(song) : null;
				return melody ? Response.json(melody) : new Response('Not prepared yet', { status: 404 });
			}
			if (url.pathname === '/api/problems' && request.method === 'POST') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				const body = (await request.json().catch(() => ({}))) as { action?: string; id?: string };
				return handleProblemAction(body.action, body.id);
			}
			if (url.pathname === '/api/help') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				return Response.json(helpStatus());
			}
			if (url.pathname === '/api/tools') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				if (request.method === 'POST') {
					const body = (await request.json().catch(() => ({}))) as Partial<ToolSettings>;
					if (typeof body.autoUpdateDownloader === 'boolean') {
						toolSettings = { ...toolSettings, autoUpdateDownloader: body.autoUpdateDownloader };
						saveToolSettings(TOOL_SETTINGS_FILE, toolSettings);
					}
				}
				return Response.json({
					managed: MANAGED_TOOLS,
					canUpdate: downloaderUpdate.run !== null,
					downloader: toolVersion(YTDLP_BIN, ['--version']),
					settings: toolSettings
				});
			}
			if (url.pathname === '/api/help/update-downloader' && request.method === 'POST') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				if (!downloaderUpdate.run) return Response.json({ error: 'Not available yet.' }, { status: 409 });
				try {
					const version = await downloaderUpdate.run();
					log.info('yt-dlp', `Updated the downloader to ${version}.`);
					clearAndSend({ code: 'ytdlp-outdated' });
					return Response.json({ version });
				} catch (error) {
					const detail = error instanceof Error ? error.message : String(error);
					report(classifyToolFailure('yt-dlp', 1, detail), 'yt-dlp', { detail: `Update failed: ${detail}` });
					return Response.json({ error: 'The update did not work. Check the internet connection.' }, { status: 502 });
				}
			}
			const lyricsPath = SONG_LYRICS.exec(url.pathname);
			if (lyricsPath) {
				const id = decodeURIComponent(lyricsPath[1]);
				const known = [room.nowPlaying, ...room.queue, ...room.history].some((entry) => entry?.song.id === id);
				const dir = known ? await packageDirFor(DATA_DIR, STEMS_DIR, id) : null;
				const file = dir ? Bun.file(join(dir, 'lyrics.json')) : null;
				if (!file || !(await file.exists())) return new Response('Not prepared yet', { status: 404 });
				try {
					return Response.json(parseTimedLyrics(await file.json()));
				} catch (error) {
					console.error(`Bad lyrics for ${id}: ${error instanceof Error ? error.message : error}`);
					return new Response('Lyrics file is damaged', { status: 500 });
				}
			}
			const mapPath = SONG_MAP.exec(url.pathname);
			if (mapPath) {
				const id = decodeURIComponent(mapPath[1]);
				const song = [room.nowPlaying, ...room.queue, ...room.history].find((entry) => entry?.song.id === id)?.song;
				const map = song ? (songMaps.get(id) ?? (await loadSongMap(song))) : null;
				if (song && map) songMaps.set(id, map);
				return map ? Response.json(map) : new Response('Not prepared yet', { status: 404 });
			}
			const partsFile = await partsApi.handle(request, url, room);
			if (partsFile) return partsFile;
			const stageFile = await stageApi.handle(url, room);
			if (stageFile) return stageFile;
			if (url.pathname.startsWith('/api/photos')) {
				const answer = await photos.handle(request, url);
				if (answer) return answer;
			}
			if (url.pathname.startsWith('/api/pictures')) {
				const answer = await pictures.handle(request, url);
				if (answer) return answer;
			}
			if (url.pathname === '/api/diagnostics') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
				return Response.json(diagnostics(url.searchParams.get('names') === '1'), {
					headers: { 'content-disposition': `attachment; filename="songbird-diagnostics-${stamp}.json"` }
				});
			}
			const stem = STEM_PATH.exec(url.pathname);
			if (stem) {
				const file = Bun.file(join(STEMS_DIR, stem[1], stem[2], stem[3]));
				return (await file.exists()) ? new Response(file) : new Response('Not found', { status: 404 });
			}
			if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
			return serveFile(url.pathname);
		},
		websocket: {
			open(ws) {
				const { admission } = ws.data;
				if ('reject' in admission) {
					const message: ServerMessage =
						admission.reject === 'reload'
							? { type: 'reload' }
							: {
									type: 'error',
									message: admission.reject === 'host-key' ? 'This screen needs the host key.' : 'Unknown screen.'
								};
					ws.send(JSON.stringify(message));
					ws.close(4001, admission.reject);
					return;
				}
				ws.subscribe('room');
				const audience: Audience = admission.peer.role;
				ws.subscribe(`problems:${audience}`);
				ws.send(JSON.stringify({ type: 'problems', problems: forAudience(problems, audience) } satisfies ServerMessage));
				if (admission.peer.role === 'guest') listeners++;
				announce();
				ws.send(JSON.stringify(libraryMessage()));
				ws.send(JSON.stringify({ type: 'prep', songs: prep.all() } satisfies ServerMessage));
				ws.send(JSON.stringify(suggestions.flags()));
			},
			message(ws, text) {
				const { admission } = ws.data;
				if (typeof text !== 'string' || !('peer' in admission)) return;
				const libraryRequest = parseLibraryMessage(text);
				if (libraryRequest) return handleLibrary(ws, libraryRequest, admission.peer as Peer);
				const suggestRequest = parseSuggestMessage(text, parseSong);
				if (suggestRequest) return void suggestions.handle(ws, suggestRequest, admission.peer as Peer);
				const now = Date.now();
				const result = handleSocketText(room, text, admission.peer as Peer, {
					now,
					newId: () => crypto.randomUUID(),
					listeners,
					scoring,
					songMap: (id) => songMaps.get(id) ?? null
				});
				if (result.state) {
					const after = result.state;
					const leftStage = songsThatLeftStage(room, after, now).map((entry) => entry.song.id);
					const recorded = recordChange(library, room, after, now, (entry) => ({
						cheers: cheersBySong.get(entry.id),
						score: finalScore(after.scores, entry.id)
					}));
					changeLibrary(updateRecap(recorded, after, now));
					// Each scored singer's voice learns from the song that just ended.
					suggestions.learn(scoring.takePerformances());
					for (const id of cheersBySong.keys()) if (id !== result.state.nowPlaying?.id) cheersBySong.delete(id);
					room = result.state;
					saveRoom();
					void followSong();
					void followParts();
					followSongMaps();
					prefetchFacts(room, facts);
					followPrep();
					if (leftStage.length) tidySongs({ kind: 'sung', songIds: leftStage });
				}
				const playing = room.nowPlaying;
				if (playing && result.broadcast.some((message) => message.type === 'reaction'))
					cheersBySong.set(playing.id, (cheersBySong.get(playing.id) ?? 0) + 1);
				if (result.reply) ws.send(JSON.stringify(result.reply));
				// followPrep may have changed the room again (holding a song that is not ready), so
				// screens get the room as it is now.
				for (const message of result.broadcast)
					server.publish('room', JSON.stringify(message.type === 'state' ? { ...message, state: room } : message));
			},
			close(ws) {
				const { admission } = ws.data;
				if (!('peer' in admission)) return;
				if (admission.peer.role === 'guest') listeners = Math.max(0, listeners - 1);
				suggestions.close(ws);
				announce();
			}
		}
	});
}

let server: ReturnType<typeof serve>;
try {
	server = serve(PORT);
} catch (error) {
	if (MODE !== 'desktop') throw error;
	server = serve(0);
}

/** Sends the room to every screen, so counts and addresses stay right. */
function announce() {
	publish({ type: 'state', state: room, listeners, serverTime: Date.now() });
}

function publish(message: ServerMessage) {
	// Prep can report before the server is listening (songs already prepared on disk).
	if (typeof server !== 'undefined') server.publish('room', JSON.stringify(message));
}

/** Changes the room from the server's side (not from a message), saves it and tells everyone. */
function setRoom(next: RoomState) {
	room = next;
	saveRoom();
	announce();
}

/**
 * After any change to the room or to prep: prepare what tonight needs, and hold the song on stage
 * until its stems exist (src/lib/core/prep.ts).
 */
function followPrep() {
	prep.want(songsToPrepare(room));
	const next = applyPrepToPlayback(room, (songId) => prep.isPlayable(songId), Date.now());
	if (next !== room) setRoom(next);
}

function lanAddresses(): string[] {
	return Object.values(networkInterfaces())
		.flat()
		.filter((net) => net && net.family === 'IPv4' && !net.internal)
		.map((net) => `http://${net!.address}:${server.port}`);
}

function updateJoin() {
	const current = remote.current();
	room = { ...room, join: { local: lanAddresses()[0] ?? null, remote: current, fixed: isFixedAddress(current, tunnel?.hostname ?? null) } };
	saveRoom();
	announce();
}

sendProblems = () => {
	for (const audience of ['admin', 'stage', 'guest'] as const)
		server.publish(`problems:${audience}`, JSON.stringify({ type: 'problems', problems: forAudience(problems, audience) } satisfies ServerMessage));
};
updateJoin();
// Reopen "join from anywhere" if cloudflared stopped while it was on, or after a crash.
setInterval(() => void watchTunnel(), 5_000);
void watchTunnel();
followPrep();
// A song whose countdown runs out before its stems are ready is held at that moment.
setInterval(() => {
	const next = applyPrepToPlayback(room, (songId) => prep.isPlayable(songId), Date.now());
	if (next !== room) setRoom(next);
}, 1000);
void followSong();
void followParts();
followSongMaps();
// At start: clear work left by a stop part way, then song files from a night that is over (the
// app may have closed before the recap), else only what the size limit needs.
songStorage.clearLeftovers(Date.now());
{
	const last = Math.max(0, ...lastSungAt().values());
	const busy = !!room.nowPlaying || room.queue.length > 0;
	tidySongs(nightIsOver(last || null, busy, Date.now()) ? { kind: 'night-over' } : { kind: 'check' });
}
prepareFavoritesAhead();
// The night's recap shows by itself after a quiet hour (library.ts updateRecap).
setInterval(() => changeLibrary(updateRecap(library, room, Date.now())), 60_000);
// Live scores go out four times a second while someone sings.
setInterval(() => {
	const update = scoring.flush();
	if (update) server.publish('room', JSON.stringify(update));
}, 250);
const local = `http://localhost:${server.port}`;
log.info('room', `Songbird room ${room.code} is running (${MODE}, app ${APP_VERSION}).`);
console.log(`  Stage: ${local}/stage#key=${HOST_KEY}`);
console.log(`  Admin: ${local}/admin#key=${HOST_KEY}`);
console.log(`  Phones join at: ${room.join.local ?? local}`);
// The desktop app reads this line to open its windows.
console.log(`SONGBIRD_READY ${JSON.stringify({ port: server.port, key: HOST_KEY, code: room.code })}`);

async function watchTunnel() {
	if (tunnelBusy || tunnelStep(tunnelWatch, remote.current(), Date.now()) !== 'reopen') return;
	tunnelBusy = true;
	let result: { publicUrl: string } | { error: unknown };
	try {
		result = await remote.open(`http://localhost:${server.port}`);
	} catch (error) {
		result = { error };
	}
	tunnelBusy = false;
	// The host may have turned it off while this try was running.
	if (!tunnelWatch.wanted) return void (await remote.close());
	const next = afterTunnelTry(tunnelWatch, result, Date.now());
	tunnelWatch = next.watch;
	if (next.tell === 'tunnel-failed') {
		const detail = 'error' in result ? (result.error instanceof Error ? result.error.message : String(result.error)) : undefined;
		report('tunnel-failed', 'tunnel', { detail });
	} else if (next.tell) {
		clearAndSend({ code: 'tunnel-failed' });
		report(next.tell, 'tunnel', { subject: 'Join from anywhere', detail: `Reopened at ${'publicUrl' in result ? result.publicUrl : ''}` });
	}
	updateJoin();
}

/** Dismiss, Try again, or Try all failed songs again, from the admin Problems card and Help. */
async function handleProblemAction(action: string | undefined, id: string | undefined): Promise<Response> {
	if (action === 'retry-failed') {
		const songs = problems.filter((item) => item.songId && describe(item.code).retry !== 'none');
		if (!songRetry.run) return Response.json({ error: 'Songs cannot be retried yet.' }, { status: 409 });
		for (const item of songs) {
			clearAndSend({ id: item.id });
			void songRetry.run(item.songId!);
		}
		return Response.json({ retried: songs.length });
	}
	const problem = problems.find((item) => item.id === id);
	if (!problem) return Response.json({ error: 'That problem is already gone.' }, { status: 404 });
	if (action === 'dismiss') {
		clearAndSend({ id: problem.id });
		return Response.json({ ok: true });
	}
	if (action !== 'retry') return Response.json({ error: 'Unknown action.' }, { status: 400 });
	switch (retryTarget(problem)) {
		case 'tunnel':
			tunnelWatch = { ...newTunnelWatch(true, tunnelWatch.lastUrl) };
			clearAndSend({ id: problem.id });
			void watchTunnel();
			return Response.json({ ok: true });
		case 'tools':
			clearAndSend({ id: problem.id });
			void fetchTools();
			return Response.json({ ok: true });
		case 'song':
			if (!songRetry.run) return Response.json({ error: 'Songs cannot be retried yet.' }, { status: 409 });
			clearAndSend({ id: problem.id });
			void songRetry.run(problem.songId!);
			return Response.json({ ok: true });
		case 'clear':
			clearAndSend({ id: problem.id });
			return Response.json({ ok: true });
	}
}

/** What the Help page shows: each helper program's state, and which help buttons work here. */
function helpStatus() {
	const version = (name: string, bin: string) => {
		const text = toolVersion(bin, ['--version']);
		const missing = text === 'not found' || text.startsWith('not working');
		return { id: name, state: missing ? 'missing' : 'ready', detail: missing ? text : text.slice(0, 60) };
	};
	const actions: HelpAction[] = ['export-diagnostics', 'test-mics', 'restart-tunnel'];
	if (songRetry.run) actions.push('retry-failed');
	if (downloaderUpdate.run) actions.push('update-downloader');
	return {
		helpers: [
			{ id: 'room', state: 'ready', detail: `Room ${room.code}` },
			version('downloader', YTDLP_BIN),
			version('separator', process.env.SONGBIRD_PROCESSOR ?? 'songbird-processor'),
			{
				id: 'tunnel',
				state: remote.current() ? 'ready' : tunnelWatch.wanted ? 'reconnecting' : 'off',
				detail: remote.current() ?? ''
			}
		],
		actions
	};
}

/**
 * The bundle the host can export from Help: versions, system, the room without names (unless
 * asked), current problems and the redacted log. It is only made when the host asks, and it
 * stays on this computer until they choose to share it.
 */
function diagnostics(includeNames: boolean): DiagnosticsBundle {
	let freeDiskGb: number | null = null;
	try {
		const disk = statfsSync(DATA_DIR);
		freeDiskGb = Math.round(((disk.bavail * disk.bsize) / 1e9) * 10) / 10;
	} catch {
		// Not every system reports it.
	}
	return {
		createdAt: new Date().toISOString(),
		app: { version: APP_VERSION, protocol: PROTOCOL_VERSION, mode: MODE },
		system: { os: `${platform()} ${release()}`, arch: arch(), cpus: cpus().length, memoryGb: Math.round(totalmem() / 1e9), freeDiskGb },
		tools: {
			'yt-dlp': toolVersion(process.env.SONGBIRD_YTDLP ?? 'yt-dlp', ['--version']),
			cloudflared: toolVersion(process.env.CLOUDFLARED ?? 'cloudflared', ['--version']),
			processor: toolVersion(process.env.SONGBIRD_PROCESSOR ?? 'songbird-processor', ['--version'])
		},
		room: summarizeRoom(room, includeNames),
		problems,
		log: log.tail(500)
	};
}

function toolVersion(bin: string, args: string[]): string {
	try {
		const result = Bun.spawnSync([bin, ...args], { stdout: 'pipe', stderr: 'pipe', timeout: 3000 });
		const text = (result.stdout.toString() || result.stderr.toString()).trim().split('\n')[0] ?? '';
		return result.success ? text : `not working (exit ${result.exitCode})`;
	} catch {
		return 'not found';
	}
}

process.on('uncaughtException', (error) => {
	log.error('room', 'The room server hit an unexpected error and will restart.', { detail: error.stack ?? String(error) });
	// Exit without the clean-exit mark: the desktop app restarts the server and the room resumes.
	process.exit(1);
});
process.on('unhandledRejection', (reason) => {
	log.error('room', 'An unexpected error was ignored.', {
		detail: reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)
	});
});

/**
 * `clean` is false when the desktop app vanished without saying goodbye (it crashed or was
 * killed): the room is still saved, and the next start resumes it with the song paused.
 */
async function shutDown(clean = true) {
	await remote.close();
	if (clean) roomFile.markCleanExit();
	log.info('room', clean ? 'Stopped cleanly.' : 'The desktop app went away; stopping.');
	process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => shutDown(true));
// In the desktop app: it writes "quit" when the host closes it. If its end of our input pipe
// closes without that, the app was killed or crashed, so stop without the clean-exit mark.
if (MODE === 'desktop') {
	process.stdin.on('data', (chunk) => {
		if (String(chunk).includes('quit')) shutDown(true);
	});
	process.stdin.on('end', () => shutDown(false));
	process.stdin.on('close', () => shutDown(false));
	process.stdin.resume();
}
