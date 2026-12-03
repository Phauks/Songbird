import { parseClientMessage, type Role, type ServerMessage } from './protocol.ts';
import type { RoomState } from './queue.ts';
import { applyMessage } from './room.ts';
import { PROTOCOL_VERSION } from './version.ts';

/** Who is on a socket, kept by the room server. */
export interface Peer {
	role: Role;
	/** The guest's name, sent when they join. */
	name?: string;
	/** A random id the phone keeps, so it can remove the songs it queued. */
	deviceId?: string;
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
 * The one place a room handles a socket message. The room server (box/server.ts, which the
 * desktop app runs) only stores the state and sends what this returns.
 */
export function handleSocketText(
	state: RoomState,
	text: string,
	peer: Peer,
	context: { now: number; newId: () => string; listeners: number }
): HubResult {
	const message = parseClientMessage(text);
	if (!message) return { broadcast: [], reply: { type: 'error', message: 'Message not understood.' } };
	const outcome = applyMessage(state, message, peer.role, {
		now: context.now,
		newId: context.newId,
		sender: peer.name,
		deviceId: peer.deviceId
	});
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
				broadcast: [{ type: 'state', state: outcome.state, listeners: context.listeners, serverTime: context.now }]
			};
	}
}

export type Admission = { peer: Peer } | { reject: 'reload' | 'role' | 'host-key' };

/**
 * Decides who a new socket is, from its URL: `?v=1&role=guest&name=Ana&device=…`.
 * The stage and admin screens need the host key, which only the desktop app knows and puts in
 * the address of its own windows; anyone else on the Wi-Fi is a guest. A screen built for
 * another protocol version is told to reload.
 */
export function admit(url: URL, hostKey: string): Admission {
	if (url.searchParams.get('v') !== String(PROTOCOL_VERSION)) return { reject: 'reload' };
	const role = url.searchParams.get('role');
	if (role !== 'stage' && role !== 'admin' && role !== 'guest') return { reject: 'role' };
	if (role !== 'guest' && !isHostKey(url.searchParams.get('key') ?? '', hostKey)) return { reject: 'host-key' };
	const name = url.searchParams.get('name')?.slice(0, 48) || undefined;
	const device = url.searchParams.get('device');
	const deviceId = device && /^[A-Za-z0-9_-]{8,64}$/.test(device) ? device : undefined;
	return { peer: { role, name, deviceId } };
}

/** True when `given` is the host key. Compares in time that does not depend on where they differ. */
export function isHostKey(given: string, expected: string): boolean {
	if (!expected || given.length !== expected.length) return false;
	let difference = 0;
	for (let i = 0; i < given.length; i++) difference |= given.charCodeAt(i) ^ expected.charCodeAt(i);
	return difference === 0;
}
