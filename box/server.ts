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
import { existsSync, statfsSync } from 'node:fs';
import { arch, cpus, networkInterfaces, platform, release, totalmem } from 'node:os';
import { join, normalize } from 'node:path';
import { admit, handleSocketText, isHostKey, type Admission, type Peer } from '../src/lib/core/hub.ts';
import { firstWorking } from '../src/lib/core/catalog.ts';
import { demoCatalog } from '../src/lib/core/demo-catalog.ts';
import type { CatalogProvider, RemoteAccess } from '../src/lib/core/ports.ts';
import { isRoomCode, newRoomCode, type ServerMessage } from '../src/lib/core/protocol.ts';
import { upgradeRoom, type RoomState } from '../src/lib/core/queue.ts';
import { APP_VERSION, PROTOCOL_VERSION, type VersionInfo } from '../src/lib/core/version.ts';
import { DeezerCatalog } from './catalog-deezer.ts';
import { MusicBrainzCatalog } from './catalog-musicbrainz.ts';
import { NamedTunnel, QuickTunnel, tunnelSettings } from './remote-access.ts';
import { firstThatOpens } from '../src/lib/core/remote.ts';
import { demoMelody } from '../src/lib/core/demo-melody.ts';
import { LiveScoring } from '../src/lib/core/live-score.ts';
import { parseMelody, type Melody } from '../src/lib/core/melody.ts';
import type { Song } from '../src/lib/core/songs.ts';
import { ProcessorMelody } from './melody.ts';
import { packageDirFor } from './song-packages.ts';
import { FactStore } from './facts.ts';
import { handleFacts, prefetchFacts } from './facts-api.ts';
import { Log } from './log.ts';
import { RoomFile } from './room-file.ts';
import { afterTunnelTry, newTunnelWatch, resumeAfterCrash, tunnelStep } from '../src/lib/core/recovery.ts';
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

const PORT = Number(process.env.PORT ?? 8080);
const BUILD_DIR = process.env.SONGBIRD_BUILD ?? join(import.meta.dir, '..', 'build');
const DATA_DIR = process.env.SONGBIRD_DATA ?? join(import.meta.dir, '..', '.box-data');
const STEMS_DIR = process.env.SONGBIRD_STEMS ?? join(DATA_DIR, 'stems');
const MODE: VersionInfo['mode'] = process.env.SONGBIRD_MODE === 'desktop' ? 'desktop' : 'box';
/** Only the desktop app (or whoever reads this server's output) knows it. */
const HOST_KEY = process.env.SONGBIRD_HOST_KEY || randomBytes(18).toString('base64url');
/** Stem files from the processor: /api/stems/<sha256>/<model>/<file>.wav */
const STEM_PATH = /^\/api\/stems\/([0-9a-f]{64})\/([A-Za-z0-9._-]{1,64})\/([A-Za-z0-9_-]{1,64}\.wav)$/;

/** Song melodies at /api/songs/<song id>/melody. */
const SONG_MELODY = /^\/api\/songs\/([A-Za-z0-9:._%-]{1,200})\/melody$/;
/** The Rust processor, for making a melody a prepared song does not have yet. */
const PROCESSOR_BIN = process.env.SONGBIRD_PROCESSOR ?? '';

type SocketData = { admission: Admission };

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
/** Keeps "Let guests join from anywhere" up, also after a crash (src/lib/core/recovery.ts). */
let tunnelWatch = newTunnelWatch(room.join.remote !== null, room.join.remote);
let tunnelBusy = false;
/**
 * Guests joining from anywhere: a named Cloudflare Tunnel when the host has set one up (stable
 * address on their own domain), else a Quick Tunnel (Trevor, 2026-12-03). The token stays in
 * this process; only the public address reaches the screens.
 */
const tunnel = tunnelSettings(DATA_DIR);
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
/** Phones connected as guests; the stage and admin windows are not counted. */
let listeners = 0;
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
				if (PROCESSOR_BIN) return new ProcessorMelody(PROCESSOR_BIN).melodyFor(dir);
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

/** Points live scoring at the song now on stage, once its melody is read. */
async function followSong() {
	const entry = room.nowPlaying;
	if (!entry) return scoring.setSong(null, null);
	if (scoring.entryId === entry.id) return;
	const melody = await melodyFor(entry.song);
	if (room.nowPlaying?.id === entry.id) scoring.setSong(entry.id, melody);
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
				return Response.json({ mode: MODE, app: APP_VERSION, protocol: PROTOCOL_VERSION } satisfies VersionInfo);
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
			const melodyPath = SONG_MELODY.exec(url.pathname);
			if (melodyPath) {
				const id = decodeURIComponent(melodyPath[1]);
				const song = [room.nowPlaying, ...room.queue, ...room.history].find((entry) => entry?.song.id === id)?.song;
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
			},
			message(ws, text) {
				const { admission } = ws.data;
				if (typeof text !== 'string' || !('peer' in admission)) return;
				const now = Date.now();
				const result = handleSocketText(room, text, admission.peer as Peer, {
					now,
					newId: () => crypto.randomUUID(),
					listeners,
					scoring
				});
				if (result.state) {
					room = result.state;
					saveRoom();
					void followSong();
					prefetchFacts(room, facts);
				}
				if (result.reply) ws.send(JSON.stringify(result.reply));
				for (const message of result.broadcast) server.publish('room', JSON.stringify(message));
			},
			close(ws) {
				const { admission } = ws.data;
				if (!('peer' in admission)) return;
				if (admission.peer.role === 'guest') listeners = Math.max(0, listeners - 1);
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
	const message: ServerMessage = { type: 'state', state: room, listeners, serverTime: Date.now() };
	server.publish('room', JSON.stringify(message));
}

function lanAddresses(): string[] {
	return Object.values(networkInterfaces())
		.flat()
		.filter((net) => net && net.family === 'IPv4' && !net.internal)
		.map((net) => `http://${net!.address}:${server.port}`);
}

function updateJoin() {
	room = { ...room, join: { local: lanAddresses()[0] ?? null, remote: remote.current() } };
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
void followSong();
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
			version('downloader', process.env.SONGBIRD_YTDLP ?? 'yt-dlp'),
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
