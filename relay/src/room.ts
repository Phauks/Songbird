/**
 * One Songbird room for one night, named by its code: the room itself runs here (Trevor,
 * 2026-12-04: "Yes, browser only", plan https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r).
 * Every screen (host, stage, phones) keeps one socket to it, and the rules are the shared ones in
 * src/lib/core: `admit` decides who a socket is and `handleSocketText` handles each message. This
 * file only stores the room, sends what the rules return and ends the room after the night.
 *
 * Sockets use the WebSocket Hibernation API, so the object is not billed while it waits between
 * messages (https://developers.cloudflare.com/durable-objects/best-practices/websockets/). Each
 * socket's tags say what it is: `screen` for every one, then `stage`, `admin` or `guest`. What it
 * keeps across hibernation is the room in storage and each socket's peer in its attachment.
 *
 * Not here yet (later steps of the plan): favorites and history, suggestions, song prep on the
 * rented GPU, song files, photos and pictures. Their messages get no answer for now.
 */
import { DurableObject } from 'cloudflare:workers';
import { admit, handleSocketText, type Peer } from '../../src/lib/core/room/hub.ts';
import { newRoomCode, type ServerMessage } from '../../src/lib/core/room/protocol.ts';
import { emptyRoom, type RoomState } from '../../src/lib/core/room/queue.ts';
import { hashSecret, relayJoinUrl, RELAY_ROOM_TTL_MS, roomExpired, sameHash } from '../../src/lib/core/joining/relay.ts';
import { emptyLibrary, libraryView, parseLibraryMessage } from '../../src/lib/core/songs/library.ts';
import { parseSuggestMessage } from '../../src/lib/core/suggest/messages.ts';
import { parseSong } from '../../src/lib/core/room/protocol.ts';
import { LiveScoring } from '../../src/lib/core/singing/live-score.ts';
import type { Env } from './index.ts';

/** What a socket keeps through hibernation. */
interface Attachment {
	peer: Peer;
}

export class Room extends DurableObject<Env> {
	/** The room, read from storage once per wake. */
	private room: RoomState | null = null;
	/**
	 * Scoring of the song on stage. It lives in memory: the object stays awake while phones send
	 * pitch readings, and a song's score starts over if it ever sleeps in the middle of one.
	 */
	private readonly scoring = new LiveScoring();

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// Keep-alive pings are answered without waking the object.
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	/** Takes this code for a new night. False if the code is still in use tonight. */
	async claim(secret: string, code: string, origin: string): Promise<boolean> {
		const taken = await this.ctx.storage.get<number>('hostSeenAt');
		if (taken !== undefined && !roomExpired(taken, Date.now())) return false;
		await this.ctx.storage.deleteAll();
		const room: RoomState = { ...emptyRoom(newRoomCode()), join: { url: relayJoinUrl(origin, code), code, installable: true } };
		await this.ctx.storage.put({ secretHash: await hashSecret(secret), hostSeenAt: Date.now(), room });
		await this.ctx.storage.setAlarm(Date.now() + RELAY_ROOM_TTL_MS);
		this.room = room;
		return true;
	}

	/** Whether phones can join: claimed and not over. */
	async isOpen(): Promise<boolean> {
		return (await this.ctx.storage.get<string>('secretHash')) !== undefined;
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const secretHash = await this.ctx.storage.get<string>('secretHash');
		if (!secretHash) return new Response('This room has closed.', { status: 404, headers: { 'x-relay': 'gone' } });
		if (url.pathname === '/api/socket') return this.openSocket(request, url, secretHash);
		return Response.json({ error: 'not-found' }, { status: 404 });
	}

	private async openSocket(request: Request, url: URL, secretHash: string): Promise<Response> {
		if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
		const keyHash = await hashSecret(url.searchParams.get('key') ?? '');
		const admission = admit(url, (given) => given.length > 0 && sameHash(keyHash, secretHash));
		const pair = new WebSocketPair();
		const socket = pair[1];
		if ('reject' in admission) {
			socket.accept();
			const message: ServerMessage =
				admission.reject === 'reload' ? { type: 'reload' } : { type: 'error', reason: admission.reject === 'host-key' ? 'host-key' : 'unknown-screen' };
			socket.send(JSON.stringify(message));
			socket.close(4001, admission.reject);
			return new Response(null, { status: 101, webSocket: pair[0] });
		}
		const { peer } = admission;
		this.ctx.acceptWebSocket(socket, ['screen', peer.role]);
		socket.serializeAttachment({ peer } satisfies Attachment);
		if (peer.role !== 'guest') await this.seen();
		const room = await this.load();
		socket.send(JSON.stringify({ type: 'problems', problems: [] } satisfies ServerMessage));
		socket.send(JSON.stringify({ type: 'library', library: libraryView(emptyLibrary()) } satisfies ServerMessage));
		socket.send(JSON.stringify({ type: 'prep', songs: [] } satisfies ServerMessage));
		socket.send(JSON.stringify({ type: 'suggestOn', fits: false, taste: false, rangeCheck: false } satisfies ServerMessage));
		// Everyone hears the new guest count; the new screen gets the room with it.
		this.announce(room);
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		if (typeof message !== 'string') return;
		const peer = (ws.deserializeAttachment() as Attachment | null)?.peer;
		if (!peer) return ws.close(1011, 'unknown screen');
		// Favorites, history and suggestions come in a later step; their messages wait until then.
		if (parseLibraryMessage(message) || parseSuggestMessage(message, parseSong)) return;
		const room = await this.load();
		const now = Date.now();
		const result = handleSocketText(room, message, peer, {
			now,
			newId: () => crypto.randomUUID(),
			listeners: this.listeners(),
			scoring: this.scoring,
			present: () => this.present(),
			random: Math.random
		});
		if (result.state) await this.save(result.state);
		if (result.reply) ws.send(JSON.stringify(result.reply));
		for (const out of result.broadcast) this.broadcast(out);
		if (peer.role !== 'guest' && result.state) await this.seen();
	}

	async webSocketClose(ws: WebSocket): Promise<void> {
		const peer = (ws.deserializeAttachment() as Attachment | null)?.peer;
		if (!peer) return;
		if (peer.role !== 'guest') await this.seen();
		this.announce(await this.load(), ws);
	}

	async webSocketError(ws: WebSocket): Promise<void> {
		await this.webSocketClose(ws);
	}

	/**
	 * The night is over once no host screen has been seen for the room's time to live: every
	 * screen is closed, the room is deleted and its code is free again.
	 */
	async alarm(): Promise<void> {
		if (this.ctx.getWebSockets('admin').length || this.ctx.getWebSockets('stage').length) return this.seen();
		const seenAt = (await this.ctx.storage.get<number>('hostSeenAt')) ?? 0;
		if (roomExpired(seenAt, Date.now())) {
			for (const socket of this.ctx.getWebSockets()) socket.close(1001, 'room closed');
			await this.ctx.storage.deleteAll();
			this.room = null;
		} else {
			await this.ctx.storage.setAlarm(seenAt + RELAY_ROOM_TTL_MS);
		}
	}

	private async load(): Promise<RoomState> {
		this.room ??= (await this.ctx.storage.get<RoomState>('room')) ?? null;
		if (!this.room) throw new Error('The room has no state');
		return this.room;
	}

	private async save(room: RoomState): Promise<void> {
		this.room = room;
		await this.ctx.storage.put('room', room);
	}

	/** Sends the room to every screen, so counts stay right. `leaving` is a socket on its way out. */
	private announce(room: RoomState, leaving?: WebSocket): void {
		this.broadcast({ type: 'state', state: room, listeners: this.listeners(leaving), serverTime: Date.now() }, leaving);
	}

	private broadcast(message: ServerMessage, except?: WebSocket): void {
		const text = JSON.stringify(message);
		for (const socket of this.ctx.getWebSockets('screen')) {
			if (socket === except || socket.readyState !== WebSocket.OPEN) continue;
			try {
				socket.send(text);
			} catch {
				// A phone that went away between the check and the send.
			}
		}
	}

	/** Phones connected as guests; the stage and host screens are not counted. */
	private listeners(leaving?: WebSocket): number {
		return this.ctx.getWebSockets('guest').filter((socket) => socket !== leaving && socket.readyState === WebSocket.OPEN).length;
	}

	/** Names of the phones in the room now, for Roulette and Teams. */
	private present(): string[] {
		const names = this.ctx
			.getWebSockets('guest')
			.map((socket) => (socket.deserializeAttachment() as Attachment | null)?.peer.name)
			.filter((name): name is string => !!name);
		return [...new Set(names)];
	}

	/** A host screen was here: the night goes on for another full time to live. */
	private async seen(): Promise<void> {
		const now = Date.now();
		await this.ctx.storage.put('hostSeenAt', now);
		await this.ctx.storage.setAlarm(now + RELAY_ROOM_TTL_MS);
	}
}
