/**
 * RemoteAccess through the Songbird relay (relay/, design:
 * https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz). The laptop asks the relay for a code for
 * the night, opens one WebSocket out to its room there, and phones join at <relay>/join/<CODE>.
 *
 * Phones' requests and room sockets arrive as frames (src/lib/core/joining/relay.ts) and are replayed
 * against this room server on localhost; the answers go back the same way. The relay keeps no
 * room state and the room stays here. What phones may reach is checked again here
 * (`relayAllows`), so stems, downloads and host controls never leave even if the relay were
 * wrong. Nothing here holds a Cloudflare account token: only this room's secret, for one night.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { RemoteAccess } from '../src/lib/core/ports.ts';
import {
	decodeFrame,
	encodeFrame,
	groupSends,
	isRelayCode,
	RELAY_CHUNK,
	RELAY_CREATE_PATH,
	RELAY_HOST_PATH,
	RELAY_MAX_BODY,
	relayAllows,
	relayJoinUrl,
	roomExpired,
	type FromLaptop
} from '../src/lib/core/joining/relay.ts';

/** The relay this app uses unless SONGBIRD_RELAY says otherwise. */
export const DEFAULT_RELAY = 'https://songbird.trevorgoldsmith.dev';

/** Tonight's code and the secret that lets only this laptop host it. */
interface Night {
	code: string;
	secret: string;
	/** When the laptop was last connected; the relay frees the code 12 hours after. */
	seenAt: number;
}

interface Incoming {
	method: string;
	path: string;
	headers: [string, string][];
	chunks: Uint8Array[];
	size: number;
	abort: AbortController;
}

/** How long to wait for the relay to answer or the socket to open. */
const WAIT_MS = 15_000;
/** Keep-alive, answered by the relay without waking the room (relay/src/room.ts). */
const PING_MS = 30_000;

export class RelayAccess implements RemoteAccess {
	readonly id = 'songbird-relay';
	readonly name = 'Songbird relay';
	#socket: WebSocket | null = null;
	#url: string | null = null;
	#local = '';
	#night: Night | null;
	#requests = new Map<string, Incoming>();
	#channels = new Map<string, { socket: WebSocket; waiting: string[] }>();
	#outbox: { ch: string; text: string }[] = [];
	#flushing = false;
	#ping: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly relay: string,
		/** Where tonight's code is kept, so a restart after a crash keeps the same code. */
		private readonly nightFile: string,
		private readonly now: () => number = Date.now
	) {
		this.#night = readNight(nightFile, now());
	}

	current(): string | null {
		return this.#url;
	}

	/** Tonight's code, while there is one. */
	get code(): string | null {
		return this.#night?.code ?? null;
	}

	async open(localUrl: string): Promise<{ publicUrl: string }> {
		if (this.#url) return { publicUrl: this.#url };
		this.#local = localUrl.replace(/\/$/, '');
		const kept = this.#night && !roomExpired(this.#night.seenAt, this.now()) ? this.#night : null;
		// The code may have been freed while the laptop was away; then a new one is made.
		const night = kept && !(await this.gone(kept)) ? kept : await this.newNight();
		return this.connect(night);
	}

	/** "Make a new code": forgets tonight's code; the next open gets a fresh one. */
	async newCode(): Promise<void> {
		await this.close();
		this.#night = null;
		saveNight(this.nightFile, null);
	}

	async close(): Promise<void> {
		const socket = this.#socket;
		this.#socket = null;
		this.#url = null;
		this.stopAll();
		socket?.close(1000, 'room closed');
	}

	private async newNight(): Promise<Night> {
		const response = await fetch(new URL(RELAY_CREATE_PATH, this.relay), { method: 'POST', signal: AbortSignal.timeout(WAIT_MS) });
		if (!response.ok) throw new Error(`The relay said no to a new room (${response.status}).`);
		const body = (await response.json().catch(() => null)) as { code?: unknown; secret?: unknown } | null;
		if (typeof body?.code !== 'string' || !isRelayCode(body.code) || typeof body.secret !== 'string') throw new Error('The relay gave an odd answer.');
		const night = { code: body.code, secret: body.secret, seenAt: this.now() };
		this.#night = night;
		saveNight(this.nightFile, night);
		return night;
	}

	/** Whether the relay has freed this code (relay/src/room.ts answers 404 with x-relay: gone). */
	private async gone(night: Night): Promise<boolean> {
		const response = await fetch(new URL(`${RELAY_HOST_PATH}?code=${night.code}`, this.relay), { signal: AbortSignal.timeout(WAIT_MS) });
		await response.body?.cancel();
		return response.status === 404 && response.headers.get('x-relay') === 'gone';
	}

	/** Opens the laptop's one socket to its room on the relay. */
	private connect(night: Night): Promise<{ publicUrl: string }> {
		const address = new URL(`${RELAY_HOST_PATH}?code=${night.code}`, this.relay);
		address.protocol = address.protocol === 'http:' ? 'ws:' : 'wss:';
		const socket = socketWithHeaders(address, { authorization: `Bearer ${night.secret}` });
		socket.binaryType = 'arraybuffer';
		return new Promise((resolve, reject) => {
			let opened = false;
			const timer = setTimeout(() => {
				socket.close();
				reject(new Error('The relay did not answer in time.'));
			}, WAIT_MS);
			socket.addEventListener('open', () => {
				clearTimeout(timer);
				opened = true;
				this.#socket = socket;
				this.#url = relayJoinUrl(this.relay, night.code);
				this.seen(night);
				this.#ping = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send('ping'), PING_MS);
				resolve({ publicUrl: this.#url });
			});
			socket.addEventListener('message', (event) => this.fromRelay(event.data));
			socket.addEventListener('close', () => {
				clearTimeout(timer);
				if (!opened) return reject(new Error('The relay would not let this laptop host the room.'));
				if (this.#socket !== socket) return;
				// Dropped: current() goes null and box/join-access.ts opens it again with the same code.
				this.#socket = null;
				this.#url = null;
				this.seen(night);
				this.stopAll();
			});
		});
	}

	private seen(night: Night) {
		night.seenAt = this.now();
		saveNight(this.nightFile, night);
	}

	private fromRelay(data: unknown) {
		if (!(data instanceof ArrayBuffer)) return;
		const frame = decodeFrame(data);
		if (!frame) return;
		const header = frame.header;
		const id = typeof header.id === 'string' ? header.id : '';
		const ch = typeof header.ch === 'string' ? header.ch : '';
		switch (header.t) {
			case 'req': {
				const headers = Array.isArray(header.headers) ? (header.headers as [string, string][]) : [];
				if (typeof header.method !== 'string' || typeof header.path !== 'string' || !header.path.startsWith('/')) return;
				this.#requests.set(id, { method: header.method, path: header.path, headers, chunks: [], size: 0, abort: new AbortController() });
				return;
			}
			case 'body': {
				const request = this.#requests.get(id);
				if (!request) return;
				request.size += frame.payload.length;
				if (request.size > RELAY_MAX_BODY) {
					this.#requests.delete(id);
					return this.send({ t: 'err', id, status: 413 });
				}
				request.chunks.push(frame.payload.slice());
				return;
			}
			case 'end': {
				const request = this.#requests.get(id);
				if (request) void this.answer(id, request);
				return;
			}
			case 'cancel':
				this.#requests.get(id)?.abort.abort();
				this.#requests.delete(id);
				return;
			case 'open':
				if (typeof header.path === 'string') this.openChannel(ch, header.path, Array.isArray(header.headers) ? (header.headers as [string, string][]) : []);
				return;
			case 'msg': {
				const channel = this.#channels.get(ch);
				const text = new TextDecoder().decode(frame.payload);
				if (!channel) return;
				if (channel.socket.readyState === WebSocket.OPEN) channel.socket.send(text);
				else channel.waiting.push(text);
				return;
			}
			case 'close':
				this.#channels.get(ch)?.socket.close(1000, 'phone left');
				this.#channels.delete(ch);
				return;
		}
	}

	/** Replays a phone's request against this room server and streams the answer back. */
	private async answer(id: string, request: Incoming) {
		const url = new URL(request.path, this.#local);
		try {
			if (!relayAllows(request.method, url.pathname, url.search)) return this.send({ t: 'err', id, status: 404 });
			const body = request.chunks.length && request.method !== 'GET' && request.method !== 'HEAD' ? concat(request.chunks, request.size) : undefined;
			const response = await fetch(url, { method: request.method, headers: request.headers, body, signal: request.abort.signal, redirect: 'manual' });
			const headers: [string, string][] = [];
			response.headers.forEach((value, name) => headers.push([name, value]));
			this.send({ t: 'res', id, status: response.status, headers });
			if (response.body) {
				for await (const piece of response.body) {
					if (!this.#requests.has(id)) break;
					for (let start = 0; start < piece.length; start += RELAY_CHUNK) this.send({ t: 'body', id }, piece.subarray(start, start + RELAY_CHUNK));
				}
			}
			this.send({ t: 'end', id });
		} catch {
			if (this.#requests.has(id)) this.send({ t: 'err', id, status: 502 });
		} finally {
			this.#requests.delete(id);
		}
	}

	/** A phone's room socket: a local socket to this server, piped both ways. */
	private openChannel(ch: string, path: string, headers: [string, string][]) {
		const url = new URL(path, this.#local);
		if (!ch || url.pathname !== '/api/socket' || !relayAllows('GET', url.pathname, url.search)) return this.send({ t: 'close', ch, code: 1008 });
		url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
		const socket = socketWithHeaders(url, Object.fromEntries(headers));
		const channel = { socket, waiting: [] as string[] };
		this.#channels.set(ch, channel);
		socket.addEventListener('open', () => {
			for (const text of channel.waiting.splice(0)) socket.send(text);
		});
		socket.addEventListener('message', (event) => {
			if (typeof event.data === 'string') this.queue(ch, event.data);
		});
		socket.addEventListener('close', (event) => {
			if (this.#channels.get(ch) !== channel) return;
			this.#channels.delete(ch);
			this.send({ t: 'close', ch, code: event.code >= 1000 && event.code < 5000 && event.code !== 1005 && event.code !== 1006 ? event.code : 1011 });
		});
	}

	/** Room messages wait one turn of the event loop, so one sent to every phone goes as one frame. */
	private queue(ch: string, text: string) {
		this.#outbox.push({ ch, text });
		if (this.#flushing) return;
		this.#flushing = true;
		setTimeout(() => {
			this.#flushing = false;
			for (const group of groupSends(this.#outbox.splice(0))) this.send({ t: 'send', chs: group.chs }, group.text);
		}, 0);
	}

	private send(header: FromLaptop, payload?: Uint8Array | string) {
		if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(encodeFrame(header, payload));
	}

	private stopAll() {
		if (this.#ping) clearInterval(this.#ping);
		this.#ping = null;
		for (const request of this.#requests.values()) request.abort.abort();
		this.#requests.clear();
		for (const channel of this.#channels.values()) channel.socket.close(1001, 'relay closed');
		this.#channels.clear();
		this.#outbox = [];
	}
}

/** Bun's WebSocket takes request headers (https://bun.sh/docs/api/websockets#connect-to-a-websocket-server). */
function socketWithHeaders(url: URL, headers: Record<string, string>): WebSocket {
	const BunSocket = WebSocket as unknown as new (url: URL, options: { headers: Record<string, string> }) => WebSocket;
	return new BunSocket(url, { headers });
}

function concat(chunks: Uint8Array[], size: number): Uint8Array<ArrayBuffer> {
	const all = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		all.set(chunk, at);
		at += chunk.length;
	}
	return all;
}

function readNight(file: string, now: number): Night | null {
	try {
		if (!existsSync(file)) return null;
		const night = JSON.parse(readFileSync(file, 'utf8')) as Partial<Night>;
		if (typeof night.code !== 'string' || !isRelayCode(night.code) || typeof night.secret !== 'string' || typeof night.seenAt !== 'number') return null;
		return roomExpired(night.seenAt, now) ? null : (night as Night);
	} catch {
		return null;
	}
}

/** Saved beside the room, readable only by this user; gone once the night is over. */
function saveNight(file: string, night: Night | null) {
	try {
		const temp = `${file}.tmp`;
		writeFileSync(temp, JSON.stringify(night ?? {}), { mode: 0o600 });
		renameSync(temp, file);
	} catch {
		// Only costs a new code after a restart.
	}
}
