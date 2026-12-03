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
import {
	applyLibraryMessage,
	libraryView,
	parseLibraryMessage,
	recordChange,
	songsToPrepare,
	type Library,
	type LibraryMessage
} from '../src/lib/core/library.ts';
import type { Song } from '../src/lib/core/songs.ts';
import { JsonLibraryStore } from './library-store.ts';
import { QuickTunnel } from './remote-access.ts';

const PORT = Number(process.env.PORT ?? 8080);
const BUILD_DIR = process.env.SONGBIRD_BUILD ?? join(import.meta.dir, '..', 'build');
const DATA_DIR = process.env.SONGBIRD_DATA ?? join(import.meta.dir, '..', '.box-data');
const STEMS_DIR = process.env.SONGBIRD_STEMS ?? join(DATA_DIR, 'stems');
const ROOM_FILE = join(DATA_DIR, 'room.json');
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
 * Song search: Deezer first (no key needed). YouTube Music search is the planned fallback;
 * until it exists, the sample list keeps the app usable offline. SONGBIRD_CATALOG=demo uses
 * only the sample list.
 */
const catalog: CatalogProvider =
	process.env.SONGBIRD_CATALOG === 'demo' ? demoCatalog : firstWorking([new DeezerCatalog(), demoCatalog]);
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

/**
 * Whether a song's package (stems) is ready. Reads the pointer song preparation writes at
 * DATA_DIR/songs/<song id>/package.json.
 */
function isPrepared(song: Song): boolean {
	return existsSync(join(DATA_DIR, 'songs', song.id.replace(/[^A-Za-z0-9._-]/g, '_'), 'package.json'));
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

let libraryTimer: ReturnType<typeof setTimeout> | undefined;
/** Art arrives one song at a time; screens get one update for a batch of them. */
function announceLibrarySoon() {
	clearTimeout(libraryTimer);
	libraryTimer = setTimeout(() => server.publish('room', JSON.stringify(libraryMessage())), 300);
}

function changeLibrary(next: Library) {
	if (next === library) return;
	library = next;
	void libraryStore.save(library);
	server.publish('room', JSON.stringify(libraryMessage()));
	prepareFavoritesAhead();
}

/**
 * "Get favorites ready ahead of time": hands favorites that are not prepared yet to song
 * preparation as background work, which runs only while nothing queued for tonight is waiting.
 * TODO(song preparation): once box/prep.ts lands, call songPrep.prepare(song, { priority: 'background' })
 * for each song and use songPrep.isPrepared in isPrepared above.
 */
function prepareFavoritesAhead() {
	for (const song of songsToPrepare(library, isPrepared)) void song;
}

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
				ws.send(JSON.stringify(libraryMessage()));
			},
			message(ws, text) {
				const { admission } = ws.data;
				if (typeof text !== 'string' || !('peer' in admission)) return;
				const libraryRequest = parseLibraryMessage(text);
				if (libraryRequest) return handleLibrary(ws, libraryRequest, admission.peer as Peer);
				const now = Date.now();
				const result = handleSocketText(room, text, admission.peer as Peer, {
					now,
					newId: () => crypto.randomUUID(),
					listeners
				});
				if (result.state) {
					// TODO(scoring): add the song's final score from the pitch thread's ScoreSession.
					changeLibrary(
						recordChange(library, room, result.state, now, (entry) => ({ cheers: cheersBySong.get(entry.id) }))
					);
					for (const id of cheersBySong.keys()) if (id !== result.state.nowPlaying?.id) cheersBySong.delete(id);
					room = result.state;
					saveRoom();
				}
				const playing = room.nowPlaying;
				if (playing && result.broadcast.some((message) => message.type === 'reaction'))
					cheersBySong.set(playing.id, (cheersBySong.get(playing.id) ?? 0) + 1);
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

updateJoin();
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
