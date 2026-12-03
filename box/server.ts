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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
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
import { QuickTunnel } from './remote-access.ts';
import { FactStore } from './facts.ts';
import { handleFacts, prefetchFacts } from './facts-api.ts';
import { createPrep } from './prep-setup.ts';
import {
	applyPrepToPlayback,
	DEFAULT_PREP_SETTINGS,
	parsePrepSettings,
	songsToPrepare,
	withRecordingLength,
	type PrepSettings
} from '../src/lib/core/prep.ts';
import { basename } from 'node:path';

const PORT = Number(process.env.PORT ?? 8080);
const BUILD_DIR = process.env.SONGBIRD_BUILD ?? join(import.meta.dir, '..', 'build');
const DATA_DIR = process.env.SONGBIRD_DATA ?? join(import.meta.dir, '..', '.box-data');
const STEMS_DIR = process.env.SONGBIRD_STEMS ?? join(DATA_DIR, 'stems');
const ROOM_FILE = join(DATA_DIR, 'room.json');
const PREP_SETTINGS_FILE = join(DATA_DIR, 'prep-settings.json');
const DOWNLOADS_DIR = join(DATA_DIR, 'downloads');
/** Downloaded originals, played as they are when vocal removal is off: /api/downloads/<file> */
const DOWNLOAD_PATH = /^\/api\/downloads\/([A-Za-z0-9_-]{11}\.m4a)$/;
const MODE: VersionInfo['mode'] = process.env.SONGBIRD_MODE === 'desktop' ? 'desktop' : 'box';
/** Only the desktop app (or whoever reads this server's output) knows it. */
const HOST_KEY = process.env.SONGBIRD_HOST_KEY || randomBytes(18).toString('base64url');
/** Stem files from the processor: /api/stems/<sha256>/<model>/<file>.wav */
const STEM_PATH = /^\/api\/stems\/([0-9a-f]{64})\/([A-Za-z0-9._-]{1,64})\/([A-Za-z0-9_-]{1,64}\.wav)$/;

type SocketData = { admission: Admission };

/** One room per server. It survives a restart: it is written to a file after every change. */
let room: RoomState = loadRoom();
const remote: RemoteAccess = new QuickTunnel();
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
/**
 * Gets tonight's songs ready: find the recording, download, separate stems, melody, lyrics
 * (box/prep.ts). The song on stage waits, held, until its stems exist.
 */
let prepSettings: PrepSettings = loadPrepSettings();
const prep = createPrep({
	dataDir: DATA_DIR,
	stemsDir: STEMS_DIR,
	settings: () => prepSettings,
	downloadUrl: (path) => {
		const file = basename(path);
		return DOWNLOAD_PATH.test(`/api/downloads/${file}`) ? `/api/downloads/${file}` : null;
	},
	videoMode: () => room.display.video,
	onChange: (songs) => {
		publish({ type: 'prep', songs });
		followPrep();
	},
	onPlayable: (songId, seconds) => {
		const next = withRecordingLength(room, songId, seconds);
		if (next !== room) setRoom(next);
	}
});

function loadRoom(): RoomState {
	if (existsSync(ROOM_FILE)) {
		try {
			const saved = JSON.parse(readFileSync(ROOM_FILE, 'utf8'));
			if (saved && isRoomCode(saved.code)) return upgradeRoom(saved);
		} catch {
			// A damaged file starts a fresh room.
		}
	}
	return upgradeRoom({ code: newRoomCode() });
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
	mkdirSync(DATA_DIR, { recursive: true });
	writeFileSync(ROOM_FILE, JSON.stringify(room));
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
				} catch {
					return Response.json({ songs: [], error: 'Song search is not available right now.' }, { status: 502 });
				}
			}
			if (url.pathname.startsWith('/api/facts')) return handleFacts(request, url, room, facts, isHost(request));
			if (url.pathname === '/api/version')
				return Response.json({ mode: MODE, app: APP_VERSION, protocol: PROTOCOL_VERSION } satisfies VersionInfo);
			if (url.pathname === '/api/remote' && request.method === 'POST') {
				if (!isHost(request)) return new Response('Host only', { status: 403 });
				const { on } = (await request.json().catch(() => ({}))) as { on?: boolean };
				try {
					if (on) await remote.open(`http://localhost:${server.port}`);
					else await remote.close();
				} catch (error) {
					return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 502 });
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
			const download = DOWNLOAD_PATH.exec(url.pathname);
			if (download) {
				const file = Bun.file(join(DOWNLOADS_DIR, download[1]));
				return (await file.exists()) ? new Response(file) : new Response('Not found', { status: 404 });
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
				if (admission.peer.role === 'guest') listeners++;
				announce();
				ws.send(JSON.stringify({ type: 'prep', songs: prep.all() } satisfies ServerMessage));
			},
			message(ws, text) {
				const { admission } = ws.data;
				if (typeof text !== 'string' || !('peer' in admission)) return;
				const now = Date.now();
				const result = handleSocketText(room, text, admission.peer as Peer, {
					now,
					newId: () => crypto.randomUUID(),
					listeners
				});
				if (result.state) {
					room = result.state;
					saveRoom();
					prefetchFacts(room, facts);
					followPrep();
				}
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
	room = { ...room, join: { local: lanAddresses()[0] ?? null, remote: remote.current() } };
	saveRoom();
	announce();
}

updateJoin();
followPrep();
const local = `http://localhost:${server.port}`;
console.log(`Songbird room ${room.code} is running (${MODE}).`);
console.log(`  Stage: ${local}/stage#key=${HOST_KEY}`);
console.log(`  Admin: ${local}/admin#key=${HOST_KEY}`);
console.log(`  Phones join at: ${room.join.local ?? local}`);
// The desktop app reads this line to open its windows.
console.log(`SONGBIRD_READY ${JSON.stringify({ port: server.port, key: HOST_KEY, code: room.code })}`);

async function shutDown() {
	await remote.close();
	process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutDown);
// In the desktop app, stop when the app goes away, even if it was killed and could not say so:
// its end of our input pipe closes.
if (MODE === 'desktop') {
	process.stdin.on('end', shutDown);
	process.stdin.on('close', shutDown);
	process.stdin.resume();
}
