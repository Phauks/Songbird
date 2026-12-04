/**
 * The Songbird room server. The desktop app (src-tauri) starts it in the background and opens
 * its own windows on it; on a Songbird Box it runs on its own. It serves the built pages, runs
 * the room with the shared rules (src/lib/core/room/hub.ts) and lets phones join through the
 * Songbird relay (box/join-access.ts).
 *
 *   bun run build && bun run box
 *
 * It prints the stage and admin addresses (with the host key) and the relay phones use.
 *
 * This file only wires the parts together and starts them. Each area answers its own endpoints
 * in its own file, as a `Handler` (box/config.ts); a new area adds a file and one line to
 * `handlers` below:
 *
 *   box/live-room.ts     the room state, problems, saving and sending
 *   box/socket.ts        /api/socket
 *   box/song-data.ts     melodies, lyrics, song maps, stems, downloads
 *   box/prep-api.ts      prep retry and switches
 *   box/join-access.ts   phones joining through the Songbird relay
 *   box/help-api.ts      problems, help, diagnostics
 *   box/report-api.ts    Report a problem, Report this crash, Suggest an idea (GitHub issue links)
 *   box/library-live.ts  favorites, history and the recap
 *   box/tools-api.ts     the desktop app's helper programs and the downloader's updates
 *   box/gpu-api.ts       the optional rented GPU (box/rented-gpu.ts, providers in gpu-providers.ts)
 *   box/device-check-api.ts  Device check: hardware and step timings (box/device-probe.ts)
 *   box/facts-api.ts, box/stage-api.ts, box/photos.ts, box/pictures.ts
 */
import { firstWorking } from '../src/lib/core/songs/catalog.ts';
import { demoCatalog } from '../src/lib/core/songs/demo-catalog.ts';
import { isDemoSong } from '../src/lib/core/stage/demo-stage.ts';
import { admit, isHostKey } from '../src/lib/core/room/hub.ts';
import { LiveScoring } from '../src/lib/core/singing/live-score.ts';
import type { CatalogProvider } from '../src/lib/core/ports.ts';
import { songsThatLeftStage } from '../src/lib/core/songs/library.ts';
import { applyPrepToPlayback, slowSongOnStage, songsToPrepare, withRecordingLength } from '../src/lib/core/prep/prep.ts';
import { dropDownloadNow, nightIsOver } from '../src/lib/core/prep/storage.ts';
import { APP_VERSION, PROTOCOL_VERSION, type VersionInfo } from '../src/lib/core/updates/version.ts';
import { basename, join } from 'node:path';
import { DeezerCatalog } from './catalog-deezer.ts';
import { MusicBrainzCatalog } from './catalog-musicbrainz.ts';
import { config, errorText, HOST_KEY_HEADER, type Handler } from './config.ts';
import { handleFacts, prefetchFacts } from './facts-api.ts';
import { FactStore } from './facts.ts';
import { HelpApi } from './help-api.ts';
import { JoinAccess } from './join-access.ts';
import { LiveLibrary } from './library-live.ts';
import { JsonLibraryStore } from './library-store.ts';
import { LiveRoom } from './live-room.ts';
import { Log } from './log.ts';
import { PartsApi } from './parts-api.ts';
import { GuestPhotos } from './photos.ts';
import { Pictures } from './pictures.ts';
import { PrepApi } from './prep-api.ts';
import { gpuApi } from './gpu-api.ts';
import { gpuProviders } from './gpu-providers.ts';
import { createPrep, findTool } from './prep-setup.ts';
import { RelayAccess } from './relay-access.ts';
import { gpuKeyName, RentedGpu } from './rented-gpu.ts';
import { ReportApi } from './report-api.ts';
import { OsSecrets, secretEnvName } from './secrets.ts';
import { roomSocket, type SocketData } from './socket.ts';
import { DOWNLOAD_PATH, SongData } from './song-data.ts';
import { StageApi } from './stage-api.ts';
import { LiveStorage } from './storage-live.ts';
import { homeScreenFiles, serveFile } from './static-files.ts';
import { Suggestions } from './suggestions.ts';
import { DesktopTools } from './tools-api.ts';
import { DeviceCheckApi } from './device-check-api.ts';
import { BoxDeviceProbe } from './device-probe.ts';
import { ALL_CHECKS } from '../src/lib/core/checks/index.ts';

const isHost = (request: Request) => isHostKey(request.headers.get(HOST_KEY_HEADER) ?? '', config.hostKey);

/** The local log (no telemetry): <data>/logs/songbird.log. The host key never reaches it. */
const log = new Log(join(config.dataDir, 'logs'), [config.hostKey]);
const live = new LiveRoom(config.dataDir, log, config.restarts > 0);

/**
 * Song search: Deezer first (no key needed), then MusicBrainz if Deezer fails (Trevor,
 * 2026-12-03), then the sample list, which keeps the app usable offline. YouTube Music search
 * is still planned. SONGBIRD_CATALOG=demo uses only the sample list; =musicbrainz skips Deezer.
 */
const catalog: CatalogProvider = (() => {
	switch (config.catalog) {
		case 'demo':
			return demoCatalog;
		case 'musicbrainz':
			return firstWorking([new MusicBrainzCatalog(), demoCatalog]);
		default:
			return firstWorking([new DeezerCatalog(), new MusicBrainzCatalog(), demoCatalog]);
	}
})();

/**
 * Every guest joins through the Songbird relay (box/relay-access.ts: a code for the night on
 * songbird.trevorgoldsmith.dev; Trevor, 2026-12-04: "let's just have it all go through the
 * durable object"). Only this room's secret for the night is held here.
 */
const relay = new RelayAccess(config.relay, config.relayNightFile);
const joining = new JoinAccess(live, relay, isHost, {
	relayUrl: config.relay,
	code: () => relay.code,
	newCode: () => relay.newCode()
});

/** yt-dlp, Deno and audio.cpp, fetched on first run in the desktop app (box/tools-api.ts). */
const tools = new DesktopTools({ config, live, log, isHost });
void tools.fetch();

const prepApi = new PrepApi(config.prepSettingsFile, isHost);
/** What songs keep on disk and when they go (src/lib/core/prep/storage.ts, docs/storage.md). */
const storage = new LiveStorage({ config, live, log, isHost });
/** Scoring during the song on stage (src/lib/core/singing/live-score.ts). */
const scoring = new LiveScoring();
const songs = new SongData(live, {
	dataDir: config.dataDir,
	stemsDir: config.stemsDir,
	downloadsDir: config.downloadsDir,
	processorBin: config.processorBin,
	prepSettings: () => prepApi.settings,
	scoring
});
/** Song facts, saved per song so they work offline (docs/facts.md). */
const facts = new FactStore(join(config.dataDir, 'songs'));
/** Stem loudness and romanized lyrics for the stage (box/stage-api.ts). */
const stageApi = new StageApi({
	dataDir: config.dataDir,
	stemsDir: config.stemsDir,
	modelsDir: config.modelsDir,
	processor: config.processorBin,
	measure: () => prepApi.settings.visuals
});
/** The host's own pictures folder for the stage's pictures look (box/pictures.ts). */
const pictures = new Pictures(config.dataDir, isHost);
/** Photos guests send for the stage, shown only once the host chooses (box/photos.ts). */
const photos = new GuestPhotos(config.dataDir, isHost, () => live.room.display.guestPhotos);

/**
 * Separation on a rented GPU machine: off unless the host turns it on, with its own time and money
 * failsafes (box/rented-gpu.ts). Its API key stays in the system keychain (box/secrets.ts).
 */
const secretStore = new OsSecrets();
const gpu = new RentedGpu({
	dataDir: config.dataDir,
	processorBin: findTool('SONGBIRD_PROCESSOR', ['songbird-processor']),
	providers: gpuProviders,
	secrets: secretStore,
	log: (msg, detail) => log.info('gpu', msg, detail === undefined ? undefined : { detail: JSON.stringify(detail) })
});

/**
 * Gets tonight's songs ready: find the recording, download, separate stems, melody, lyrics
 * (box/prep.ts). The song on stage waits, held, until its stems exist.
 */
// Set just below; prep can report songs already on disk before that, so this cannot be a const.
// eslint-disable-next-line prefer-const
let library!: LiveLibrary;
const prep = createPrep({
	dataDir: config.dataDir,
	stemsDir: config.stemsDir,
	toolsDir: tools.managed ? config.tools.dir : undefined,
	ready: tools.ready,
	remote: gpu,
	settings: () => prepApi.settings,
	downloadUrl: (path) => {
		const file = basename(path);
		return DOWNLOAD_PATH.test(`/api/downloads/${file}`) ? `/api/downloads/${file}` : null;
	},
	videoMode: () => live.room.display.video,
	dropDownload: () => dropDownloadNow(storage.settings, prepApi.settings.separation),
	onChange: (statuses) => {
		live.publish({ type: 'prep', songs: statuses });
		void tools.afterPrep(statuses);
		songs.refreshPreparedMaps(statuses);
		followPrep();
		library?.announceIfFavoritesReady();
	},
	// Failures go into the shared error model: the admin's queue row and Problems card word them.
	onFailed: (song, code, detail) => live.report(code, 'prep', { songId: song.id, subject: song.title, detail }),
	onPlayable: (songId, seconds) => {
		live.clearProblems({ songId });
		const next = withRecordingLength(live.room, songId, seconds);
		if (next !== live.room) live.set(next);
		storage.tidySoon();
	}
});
/** Try again on a failed song: from its queue row (prep-api) or its problem (help-api). */
function retrySong(songId: string): boolean {
	const retried = prep.retry(songId);
	if (retried) live.clearProblems({ songId });
	return retried;
}
prepApi.retry = retrySong;
tools.retrySong = retrySong;
/**
 * Song suggestions for phones (box/suggestions.ts): learns voices from scored songs and answers
 * each phone's For you lists.
 */
const suggestions = new Suggestions({
	dataDir: config.dataDir,
	library: () => library.library,
	room: () => live.room,
	catalog,
	isPrepared: (song) => prep.isPrepared(song.id) || isDemoSong(song.id),
	readMelody: (song) => songs.storedMelody(song),
	prepareChanged: () => library.prepareFavoritesAhead(),
	prepareNow: (song) => prep.prepareInBackground([song, ...library.songsAhead().filter((other) => other.id !== song.id)]),
	duetRanges: (song) => partsApi.duetRanges(song),
	publish: (message) => live.publish(message)
});

/** Favorites and song history, kept between nights in their own file (library.ts). */
library = await LiveLibrary.open(live, {
	store: new JsonLibraryStore(join(config.dataDir, 'library.json')),
	catalog,
	prep,
	photos,
	nightOver: () => storage.tidy({ kind: 'night-over' }),
	roomForAhead: (wanted) => storage.roomForAhead(wanted),
	alsoAhead: () => suggestions.toPrepare(),
	changed: () => suggestions.changed()
});
storage.connect(prep, library);

/** Song parts for duets and groups, saved per song (box/parts-api.ts). */
const partsApi = new PartsApi({
	dataDir: config.dataDir,
	stemsDir: config.stemsDir,
	isHost,
	changed: () => {
		live.set({ ...live.room, partsRev: live.room.partsRev + 1 });
		void followParts();
	}
});

/**
 * Scores each singer of the song on stage on their own lines (duets and groups). Run after any
 * change, since the singers, their parts or the song's lyrics may have changed.
 */
let partsAsked = 0;
async function followParts() {
	const asked = ++partsAsked;
	const ranges = await partsApi.rangesFor(live.room.nowPlaying).catch(() => () => undefined);
	if (asked === partsAsked) scoring.setRanges(ranges);
}

const help = new HelpApi({ config, live, join: joining, log, isHost });
help.songRetry = async (songId) => void retrySong(songId);
help.downloaderUpdate = tools.update;
help.toolsRetry = () => void tools.fetch();

/**
 * Device check (src/lib/core/checks/), run from Help: what this computer has, and whether the
 * rented GPU that does all song prep is ready (account, machines for rent, worker program).
 */
const deviceCheck = new DeviceCheckApi({
	dataDir: config.dataDir,
	platform: config.mode === 'desktop' ? 'desktop' : 'box',
	probe: new BoxDeviceProbe({
		dataDir: config.dataDir,
		relay: config.relay,
		gpu
	}),
	checks: ALL_CHECKS,
	isHost,
	log: (message, detail) => log.info('device-check', message, detail === undefined ? undefined : { detail })
});

/**
 * Report a problem or idea as a GitHub issue link (box/report-api.ts). Every secret this process
 * holds is hidden from the report and from the diagnostics file the host may attach to it.
 */
const reports = new ReportApi({
	config,
	live,
	log,
	isHost,
	secrets: async () => {
		const keys = await Promise.all(gpuProviders.map((provider) => secretStore.get(gpuKeyName(provider.id)).catch(() => null)));
		const fromEnv = Object.entries(process.env)
			.filter(([name]) => name.startsWith(secretEnvName('')))
			.map(([, value]) => value ?? '');
		return [...keys.map((key) => key ?? ''), ...fromEnv];
	}
});
help.scrubList = (includeNames) => reports.scrubList(includeNames);

/**
 * After any change to the room or to prep: prepare what tonight needs, and hold the song on stage
 * until its stems exist (src/lib/core/prep/prep.ts).
 */
function followPrep() {
	prep.want(songsToPrepare(live.room));
	const next = applyPrepToPlayback(live.room, (songId) => prep.isPlayable(songId), Date.now());
	if (next !== live.room) live.set(next);
	// "Taking a while" on the admin and TV while the song on stage waits for its stems.
	const slow = live.room.nowPlaying ? slowSongOnStage(live.room, prep.status(live.room.nowPlaying.song.id)) : null;
	const told = live.problems.some((problem) => problem.code === 'prep-slow');
	if (slow && !told) live.report('prep-slow', 'prep', { songId: slow.song.id, subject: slow.song.title });
	if (!slow && told) live.clearProblems({ code: 'prep-slow' });
}

const handlers: Handler[] = [
	async (_request, url) => {
		if (url.pathname !== '/api/search') return null;
		const query = (url.searchParams.get('q') ?? '').slice(0, 100);
		try {
			return Response.json({ songs: await catalog.search(query) });
		} catch (error) {
			live.report('search-down', 'search', { detail: errorText(error) });
			return Response.json({ songs: [], error: 'Song search is not available right now.', code: 'search-down' }, { status: 502 });
		}
	},
	(request, url) => (url.pathname.startsWith('/api/facts') ? handleFacts(request, url, live.room, facts, isHost(request)) : null),
	(_request, url) =>
		url.pathname === '/api/version'
			? Response.json({ mode: config.mode, app: APP_VERSION, protocol: PROTOCOL_VERSION, install: joining.installable(_request) } satisfies VersionInfo)
			: null,
	homeScreenFiles(config.buildDir, (request) => joining.installable(request)),
	joining.handle,
	prepApi.handle,
	storage.handle,
	help.handle,
	reports.handle,
	tools.handle,
	songs.handle,
	(request, url) => partsApi.handle(request, url, live.room),
	(_request, url) => stageApi.handle(url, live.room),
	(request, url) => (url.pathname.startsWith('/api/photos') ? photos.handle(request, url) : null),
	(request, url) => (url.pathname.startsWith('/api/pictures') ? pictures.handle(request, url) : null),
	gpuApi(gpu, isHost),
	deviceCheck.handle
];

/** Starts on the configured port; in the desktop app, falls back to any free port if that one is taken. */
function serve(port: number) {
	return Bun.serve<SocketData>({
		port,
		hostname: '0.0.0.0',
		async fetch(request, server) {
			const url = new URL(request.url);
			if (url.pathname === '/api/socket') {
				const admission = admit(url, config.hostKey);
				if (server.upgrade(request, { data: { admission } })) return undefined;
				return new Response('Expected a WebSocket', { status: 426 });
			}
			for (const handle of handlers) {
				const answer = await handle(request, url);
				if (answer) return answer;
			}
			if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
			return serveFile(config.buildDir, url.pathname);
		},
		websocket: roomSocket({
			live,
			library,
			songs,
			scoring,
			prep,
			suggestions,
			afterChange: (before, after, now) => {
				void songs.followSong();
				void followParts();
				songs.followSongMaps();
				prefetchFacts(live.room, facts);
				followPrep();
				const leftStage = songsThatLeftStage(before, after, now).map((entry) => entry.song.id);
				if (leftStage.length) storage.tidy({ kind: 'sung', songIds: leftStage });
			}
		})
	});
}

let server: ReturnType<typeof serve>;
try {
	server = serve(config.port);
} catch (error) {
	if (config.mode !== 'desktop') throw error;
	server = serve(0);
}
live.attach(server);
joining.listen(server.port ?? config.port);

joining.updateJoin();
// Open the room on the relay now, and again whenever the connection drops.
setInterval(() => void joining.check(), 5_000);
void joining.check();
followPrep();
// A song whose countdown runs out before its stems are ready is held at that moment.
setInterval(() => {
	const next = applyPrepToPlayback(live.room, (songId) => prep.isPlayable(songId), Date.now());
	if (next !== live.room) live.set(next);
}, 1000);
void songs.followSong();
void followParts();
songs.followSongMaps();
// At start: clear work left by a stop part way, then song files from a night that is over (the
// app may have closed before the recap), else only what the size limit needs.
storage.clearLeftovers(Date.now());
{
	const last = Math.max(0, ...storage.lastSungAt().values());
	const busy = !!live.room.nowPlaying || live.room.queue.length > 0;
	storage.tidy(nightIsOver(last || null, busy, Date.now()) ? { kind: 'night-over' } : { kind: 'check' });
}
library.prepareFavoritesAhead();
// A rented GPU machine left running by a crash or a closed laptop is deleted now; one in use is
// checked against the host's limits every 30 seconds.
void gpu.cleanUpLeftovers();
setInterval(() => void gpu.tick(), 30_000);
// The night's recap shows by itself after a quiet hour (library.ts updateRecap).
setInterval(() => library.tick(Date.now()), 60_000);
// Live scores go out four times a second while someone sings.
setInterval(() => {
	const update = scoring.flush();
	if (update) server.publish('room', JSON.stringify(update));
}, 250);

const local = `http://localhost:${server.port}`;
log.info('room', `Songbird room ${live.room.code} is running (${config.mode}, app ${APP_VERSION}).`);
console.log(`  Stage: ${local}/stage#key=${config.hostKey}`);
console.log(`  Admin: ${local}/admin#key=${config.hostKey}`);
console.log(`  Phones join through the relay: ${config.relay}`);
// The desktop app reads this line to open its windows.
console.log(`SONGBIRD_READY ${JSON.stringify({ port: server.port, key: config.hostKey, code: live.room.code })}`);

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
	await joining.close();
	await gpu.close();
	if (clean) live.markCleanExit();
	log.info('room', clean ? 'Stopped cleanly.' : 'The desktop app went away; stopping.');
	process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => shutDown(true));
// In the desktop app: it writes "quit" when the host closes it. If its end of our input pipe
// closes without that, the app was killed or crashed, so stop without the clean-exit mark.
if (config.mode === 'desktop') {
	process.stdin.on('data', (chunk) => {
		if (String(chunk).includes('quit')) shutDown(true);
	});
	process.stdin.on('end', () => shutDown(false));
	process.stdin.on('close', () => shutDown(false));
	process.stdin.resume();
}
