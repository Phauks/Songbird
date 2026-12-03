/**
 * Songbird Box: the same app as the website, served from a device on the home network
 * (a Raspberry Pi 5 or any laptop) with no internet needed. It serves the built pages and
 * runs rooms with the same rules as the Cloudflare Durable Object (src/lib/core/hub.ts).
 *
 *   bun run build && bun run box
 *
 * Phones on the same Wi-Fi join at http://<this device's address>:8080.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, normalize } from 'node:path';
import { handleSocketText, peerFromUrl, type Peer } from '../src/lib/core/hub.ts';
import { isRoomCode, type ServerMessage } from '../src/lib/core/protocol.ts';
import { emptyRoom, type RoomState } from '../src/lib/core/queue.ts';
import { APP_VERSION, PROTOCOL_VERSION, type VersionInfo } from '../src/lib/core/version.ts';

const PORT = Number(process.env.PORT ?? 8080);
const BUILD_DIR = join(import.meta.dir, '..', 'build');
const DATA_DIR = process.env.SONGBIRD_DATA ?? join(import.meta.dir, '..', '.box-data');
const ROOMS_FILE = join(DATA_DIR, 'rooms.json');
const SOCKET_PATH = /^\/api\/rooms\/([A-Z]{4})\/socket$/;

type SocketData = Peer & { code: string };

/** Rooms survive a restart: they are written to a file after every change. */
const rooms = new Map<string, RoomState>(
	existsSync(ROOMS_FILE) ? Object.entries(JSON.parse(readFileSync(ROOMS_FILE, 'utf8'))) : []
);
const listeners = new Map<string, number>();

function saveRooms() {
	mkdirSync(DATA_DIR, { recursive: true });
	writeFileSync(ROOMS_FILE, JSON.stringify(Object.fromEntries(rooms)));
}

function room(code: string): RoomState {
	let state = rooms.get(code);
	if (!state) {
		state = emptyRoom(code);
		rooms.set(code, state);
	}
	return state;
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
	// Single-page app: every other path is the app shell, like the Worker's assets setting.
	return new Response(Bun.file(join(BUILD_DIR, 'index.html')));
}

const server = Bun.serve<SocketData>({
	port: PORT,
	hostname: '0.0.0.0',
	async fetch(request, server) {
		const url = new URL(request.url);
		const match = SOCKET_PATH.exec(url.pathname);
		if (match) {
			const code = match[1];
			const peer = peerFromUrl(url);
			if (!isRoomCode(code) || !peer) return new Response('Bad room or role', { status: 400 });
			if (server.upgrade(request, { data: { ...peer, code } })) return undefined;
			return new Response('Expected a WebSocket', { status: 426 });
		}
		if (url.pathname === '/api/version')
			return Response.json({ mode: 'box', app: APP_VERSION, protocol: PROTOCOL_VERSION } satisfies VersionInfo);
		if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
		return serveFile(url.pathname);
	},
	websocket: {
		open(ws) {
			const { code } = ws.data;
			ws.subscribe(code);
			listeners.set(code, (listeners.get(code) ?? 0) + 1);
			announce(code);
		},
		message(ws, text) {
			if (typeof text !== 'string') return;
			const { code } = ws.data;
			const result = handleSocketText(room(code), text, ws.data, {
				now: Date.now(),
				newId: () => crypto.randomUUID(),
				listeners: listeners.get(code) ?? 1
			});
			if (result.state) {
				rooms.set(code, result.state);
				saveRooms();
			}
			if (result.reply) ws.send(JSON.stringify(result.reply));
			for (const message of result.broadcast) server.publish(code, JSON.stringify(message));
		},
		close(ws) {
			const { code } = ws.data;
			listeners.set(code, Math.max(0, (listeners.get(code) ?? 1) - 1));
			announce(code);
		}
	}
});

/** Sends the room to everyone in it, so the screens' "phones connected" count stays right. */
function announce(code: string) {
	const message: ServerMessage = { type: 'state', state: room(code), listeners: listeners.get(code) ?? 0 };
	server.publish(code, JSON.stringify(message));
}

function lanAddresses(): string[] {
	return Object.values(networkInterfaces())
		.flat()
		.filter((net) => net && net.family === 'IPv4' && !net.internal)
		.map((net) => `http://${net!.address}:${server.port}`);
}

console.log(`Songbird Box is running.\n  On this device: http://localhost:${server.port}`);
for (const address of lanAddresses()) console.log(`  On your Wi-Fi:  ${address}`);
