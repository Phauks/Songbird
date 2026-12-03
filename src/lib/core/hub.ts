import { parseClientMessage, type Role, type ServerMessage } from './protocol.ts';
import type { RoomState } from './queue.ts';
import { applyMessage } from './room.ts';

/** Who is on a socket, kept by whichever server holds the room (Worker or Songbird Box). */
export interface Peer {
	role: Role;
	/** The guest's name, sent when they join, so they can remove their own songs. */
	name?: string;
}

export interface HubResult {
	/** The new state to save and send to everyone, when it changed. */
	state?: RoomState;
	/** Messages for every socket in the room. */
	broadcast: ServerMessage[];
	/** A message for the sender only. */
	reply?: ServerMessage;
}

/**
 * The one place a room handles a socket message. Both servers call it: the Cloudflare Durable
 * Object (worker/room.ts) for the website, and the local Bun server (box/server.ts) for a
 * Songbird Box. Each server only stores the state and sends what this returns.
 */
export function handleSocketText(
	state: RoomState,
	text: string,
	peer: Peer,
	context: { now: number; newId: () => string; listeners: number }
): HubResult {
	const message = parseClientMessage(text);
	if (!message) return { broadcast: [], reply: { type: 'error', message: 'Message not understood.' } };
	const outcome = applyMessage(state, message, peer.role, { ...context, sender: peer.name });
	switch (outcome.kind) {
		case 'error':
			return { broadcast: [], reply: { type: 'error', message: outcome.message } };
		case 'broadcast-only':
			return message.type === 'react'
				? { broadcast: [{ type: 'reaction', reaction: message.reaction, from: message.from }] }
				: { broadcast: [] };
		case 'state':
			return {
				state: outcome.state,
				broadcast: [{ type: 'state', state: outcome.state, listeners: context.listeners }]
			};
	}
}

/** Parses the role and name a socket asks for in its URL: `?role=guest&name=Ana`. */
export function peerFromUrl(url: URL): Peer | null {
	const role = url.searchParams.get('role');
	if (role !== 'stage' && role !== 'admin' && role !== 'guest') return null;
	const name = url.searchParams.get('name')?.slice(0, 48) || undefined;
	return { role, name };
}
