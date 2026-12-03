import { DurableObject } from 'cloudflare:workers';
import { handleSocketText, peerFromUrl, type Peer } from '../src/lib/core/hub.ts';
import { emptyRoom, type RoomState } from '../src/lib/core/queue.ts';
import type { ServerMessage } from '../src/lib/core/protocol.ts';

/**
 * One karaoke room for the website. Uses WebSocket Hibernation, so an idle room costs nothing
 * while phones stay connected. The rules live in src/lib/core; this only stores and sends.
 */
export class Room extends DurableObject<Env> {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const peer = peerFromUrl(url);
		const code = url.searchParams.get('code') ?? '';
		if (!peer) return new Response('Unknown role', { status: 400 });
		if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });

		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1]);
		pair[1].serializeAttachment(peer);
		await this.load(code);
		await this.announce();
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async webSocketMessage(ws: WebSocket, text: string | ArrayBuffer): Promise<void> {
		if (typeof text !== 'string') return;
		const peer = ws.deserializeAttachment() as Peer;
		const result = handleSocketText(await this.load(), text, peer, {
			now: Date.now(),
			newId: () => crypto.randomUUID(),
			listeners: this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).length
		});
		if (result.state) await this.ctx.storage.put('state', result.state);
		if (result.reply) this.send(ws, result.reply);
		for (const message of result.broadcast) for (const other of this.ctx.getWebSockets()) this.send(other, message);
	}

	async webSocketClose(ws: WebSocket, code: number): Promise<void> {
		ws.close(code === 1005 ? 1000 : code);
		await this.announce();
	}

	/** Sends the room to every open socket, so the "phones connected" count stays right. */
	private async announce(): Promise<void> {
		const sockets = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
		const message: ServerMessage = { type: 'state', state: await this.load(), listeners: sockets.length };
		for (const ws of sockets) this.send(ws, message);
	}

	private async load(code = ''): Promise<RoomState> {
		const saved = await this.ctx.storage.get<RoomState>('state');
		if (saved) return saved;
		const fresh = emptyRoom(code);
		await this.ctx.storage.put('state', fresh);
		return fresh;
	}

	/** A closing socket is still listed, and sending to it throws. */
	private send(ws: WebSocket, message: ServerMessage): void {
		if (ws.readyState !== WebSocket.OPEN) return;
		try {
			ws.send(JSON.stringify(message));
		} catch {
			// The socket closed between the check and the send; it gets the next state on reconnect.
		}
	}
}
