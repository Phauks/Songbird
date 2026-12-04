/**
 * One Songbird room on the relay, named by its code. It keeps only the hash of the laptop's
 * secret and when the laptop was last connected; the room itself lives on the laptop.
 *
 * Sockets use the WebSocket Hibernation API, so the object is not billed while it waits between
 * messages (https://developers.cloudflare.com/durable-objects/best-practices/websockets/). Each
 * socket's tags say what it is: `host` for the laptop, `guest` and `ch:<id>` for a phone.
 */
import { DurableObject } from 'cloudflare:workers';
import {
	bodyFrames,
	decodeFrame,
	encodeFrame,
	hashSecret,
	pickHeaders,
	RELAY_HOST_PATH,
	RELAY_MAX_BODY,
	RELAY_MAX_GUEST_MESSAGE,
	RELAY_REQUEST_HEADERS,
	RELAY_RESPONSE_HEADERS,
	RELAY_ROOM_TTL_MS,
	relayAllows,
	roomExpired,
	sameHash,
	type FromLaptop,
	type ToLaptop
} from '../../src/lib/core/joining/relay.ts';
import type { Env } from './index.ts';

/** How long a phone's request waits for the laptop to start answering. */
const ANSWER_WAIT_MS = 30_000;

interface Pending {
	head: (response: Response) => void;
	fail: (status: number) => void;
	body: ReadableStreamDefaultController<Uint8Array> | null;
	timer: ReturnType<typeof setTimeout>;
}

export class Room extends DurableObject<Env> {
	/** Requests waiting on the laptop. Kept in memory: a waiting request keeps the object awake. */
	private pending = new Map<string, Pending>();

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// Keep-alive pings are answered without waking the object.
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	/** Takes this code for a laptop. False if another laptop has it tonight. */
	async claim(secret: string): Promise<boolean> {
		const taken = await this.ctx.storage.get<number>('hostSeenAt');
		if (taken !== undefined && !roomExpired(taken, Date.now())) return false;
		await this.ctx.storage.deleteAll();
		await this.ctx.storage.put({ secretHash: await hashSecret(secret), hostSeenAt: Date.now() });
		await this.ctx.storage.setAlarm(Date.now() + RELAY_ROOM_TTL_MS);
		return true;
	}

	/** Whether phones can join now: claimed tonight and the laptop connected. */
	async isOpen(): Promise<boolean> {
		return this.host() !== null;
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const secretHash = await this.ctx.storage.get<string>('secretHash');
		if (!secretHash) return new Response('This room has closed.', { status: 404, headers: { 'x-relay': 'gone' } });

		if (url.pathname === RELAY_HOST_PATH) return this.connectHost(request, secretHash);

		const host = this.host();
		if (!host) return new Response('This room is not on right now.', { status: 503, headers: { 'retry-after': '5', 'cache-control': 'no-store' } });
		if (!relayAllows(request.method, url.pathname, url.search)) return new Response('Not found', { status: 404 });

		const headers = pickHeaders(request.headers, RELAY_REQUEST_HEADERS);
		headers.push(['x-forwarded-host', url.host], ['x-forwarded-proto', 'https']);
		const visitor = request.headers.get('cf-connecting-ip');
		if (visitor) headers.push(['x-forwarded-for', visitor]);

		if (url.pathname === '/api/socket') return this.connectGuest(request, host, url, headers);
		return this.pass(request, host, `${url.pathname}${url.search}`, headers);
	}

	private async connectHost(request: Request, secretHash: string): Promise<Response> {
		if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
		const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
		if (!given || !sameHash(await hashSecret(given), secretHash)) return new Response('Not this room\'s host', { status: 403 });
		// A laptop that reconnects replaces its old socket; phones reconnect through the new one.
		for (const old of this.ctx.getWebSockets('host')) old.close(1012, 'replaced');
		for (const guest of this.ctx.getWebSockets('guest')) guest.close(1012, 'room restarting');
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], ['host']);
		await this.seen();
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	private connectGuest(request: Request, host: WebSocket, url: URL, headers: [string, string][]): Response {
		if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
		const ch = crypto.randomUUID();
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], ['guest', `ch:${ch}`]);
		pair[1].serializeAttachment({ ch });
		this.toHost(host, { t: 'open', ch, path: `${url.pathname}${url.search}`, headers });
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	/** Passes a phone's request to the laptop and streams the answer back. */
	private async pass(request: Request, host: WebSocket, path: string, headers: [string, string][]): Promise<Response> {
		const body = request.body ? new Uint8Array(await request.arrayBuffer()) : new Uint8Array();
		if (body.length > RELAY_MAX_BODY) return new Response('Too large', { status: 413 });
		const id = crypto.randomUUID();
		const answer = new Promise<Response>((resolve) => {
			const pending: Pending = {
				head: resolve,
				fail: (status) => resolve(new Response(null, { status })),
				body: null,
				timer: setTimeout(() => {
					this.finish(id);
					resolve(new Response('The room did not answer.', { status: 504 }));
				}, ANSWER_WAIT_MS)
			};
			this.pending.set(id, pending);
		});
		this.toHost(host, { t: 'req', id, method: request.method, path, headers });
		for (const frame of bodyFrames(id, body)) host.send(frame);
		return answer;
	}

	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		const tags = this.ctx.getTags(ws);
		if (tags.includes('host')) return this.fromHost(message);
		const ch = (ws.deserializeAttachment() as { ch?: string } | null)?.ch;
		const host = this.host();
		if (!ch || !host) return ws.close(1012, 'room not on');
		const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
		if (text.length > RELAY_MAX_GUEST_MESSAGE) return ws.close(1009, 'message too large');
		host.send(encodeFrame({ t: 'msg', ch }, text));
	}

	async webSocketClose(ws: WebSocket): Promise<void> {
		const tags = this.ctx.getTags(ws);
		if (tags.includes('host')) {
			if (this.host(ws) !== null) return; // already replaced by a newer socket
			for (const guest of this.ctx.getWebSockets('guest')) guest.close(1012, 'room not on');
			for (const id of [...this.pending.keys()]) {
				this.pending.get(id)?.fail(503);
				this.finish(id);
			}
			await this.seen();
			return;
		}
		const ch = (ws.deserializeAttachment() as { ch?: string } | null)?.ch;
		const host = this.host();
		if (ch && host) this.toHost(host, { t: 'close', ch });
	}

	async webSocketError(ws: WebSocket): Promise<void> {
		await this.webSocketClose(ws);
	}

	/** The night is over once the laptop has been away long enough: the code is freed. */
	async alarm(): Promise<void> {
		const seenAt = (await this.ctx.storage.get<number>('hostSeenAt')) ?? 0;
		if (this.host() !== null) {
			await this.seen();
		} else if (roomExpired(seenAt, Date.now())) {
			for (const socket of this.ctx.getWebSockets()) socket.close(1001, 'room closed');
			await this.ctx.storage.deleteAll();
		} else {
			await this.ctx.storage.setAlarm(seenAt + RELAY_ROOM_TTL_MS);
		}
	}

	private fromHost(message: string | ArrayBuffer): void {
		if (typeof message === 'string') return;
		const frame = decodeFrame(message);
		if (!frame) return;
		const header = frame.header as FromLaptop;
		switch (header.t) {
			case 'send': {
				if (!Array.isArray(header.chs)) return;
				const text = new TextDecoder().decode(frame.payload);
				for (const ch of header.chs) {
					if (typeof ch === 'string') for (const guest of this.ctx.getWebSockets(`ch:${ch}`)) guest.send(text);
				}
				return;
			}
			case 'close':
				for (const guest of this.ctx.getWebSockets(`ch:${header.ch}`)) guest.close(header.code ?? 1000, 'closed by the room');
				return;
			case 'res': {
				const pending = this.pending.get(header.id);
				if (!pending || typeof header.status !== 'number') return;
				clearTimeout(pending.timer);
				const headers = new Headers();
				for (const [name, value] of Array.isArray(header.headers) ? header.headers : []) {
					if (RELAY_RESPONSE_HEADERS.includes(String(name).toLowerCase())) headers.set(name, value);
				}
				const noBody = header.status === 204 || header.status === 304;
				const body = noBody
					? null
					: new ReadableStream<Uint8Array>({
							start: (controller) => {
								pending.body = controller;
							}
						});
				pending.head(new Response(body, { status: header.status, headers }));
				if (noBody) this.finish(header.id);
				return;
			}
			case 'body':
				this.pending.get(header.id)?.body?.enqueue(frame.payload.slice());
				return;
			case 'end':
				this.finish(header.id);
				return;
			case 'err': {
				const pending = this.pending.get(header.id);
				pending?.fail(typeof header.status === 'number' ? header.status : 502);
				this.finish(header.id);
				return;
			}
		}
	}

	private finish(id: string): void {
		const pending = this.pending.get(id);
		if (!pending) return;
		clearTimeout(pending.timer);
		try {
			pending.body?.close();
		} catch {
			// Already closed by the phone going away.
		}
		this.pending.delete(id);
	}

	/** The laptop's open socket, leaving out one that is closing. */
	private host(closing?: WebSocket): WebSocket | null {
		return this.ctx.getWebSockets('host').find((socket) => socket !== closing && socket.readyState === WebSocket.OPEN) ?? null;
	}

	private toHost(host: WebSocket, header: ToLaptop): void {
		host.send(encodeFrame(header));
	}

	private async seen(): Promise<void> {
		const now = Date.now();
		await this.ctx.storage.put('hostSeenAt', now);
		await this.ctx.storage.setAlarm(now + RELAY_ROOM_TTL_MS);
	}
}
