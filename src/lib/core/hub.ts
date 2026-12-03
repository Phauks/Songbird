import type { LiveScoring } from './live-score.ts';
import { ALLOWED, parseClientMessage, type ClientMessage, type Role, type ServerMessage } from './protocol.ts';
import { songSecondsAt, type RoomState } from './queue.ts';
import type { SongMap } from './trim.ts';
import { applyMessage, withScore } from './room.ts';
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
	context: { now: number; newId: () => string; listeners: number; scoring?: LiveScoring; songMap?: (songId: string) => SongMap | null }
): HubResult {
	const message = parseClientMessage(text);
	if (!message) return { broadcast: [], reply: { type: 'error', message: 'Message not understood.' } };
	if (!ALLOWED[peer.role].includes(message.type))
		return { broadcast: [], reply: { type: 'error', message: 'Not allowed from this screen.' } };
	const mic = micMessage(state, message, peer, context);
	if (mic) return mic;
	// A song that ends is scored before it goes to history, so the stage can show the score.
	if ((message.type === 'next' || message.type === 'stop') && state.nowPlaying && context.scoring)
		state = withScore(state, context.scoring.finish(state.nowPlaying, context.now, songSecondsAt(state, context.now)));
	const outcome = applyMessage(state, message, peer.role, {
		now: context.now,
		newId: context.newId,
		sender: peer.name,
		deviceId: peer.deviceId,
		songMap: context.songMap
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

/**
 * Mic messages: pitch readings, delay checks and clock pings. A phone may only speak for its own
 * phone mic; the host's screens for any mic. Returns null for every other message.
 */
function micMessage(
	state: RoomState,
	message: ClientMessage,
	peer: Peer,
	context: { now: number; listeners: number; scoring?: LiveScoring }
): HubResult | null {
	if (message.type === 'ping') return { broadcast: [], reply: { type: 'pong', sent: message.sent, server: context.now } };
	if (message.type !== 'pitchFrames' && message.type !== 'delayHeard' && message.type !== 'checkDelay') return null;
	const mic = state.mics.find((m) => m.id === message.micId);
	if (!mic) return { broadcast: [], reply: { type: 'error', message: 'No such microphone.' } };
	if (peer.role === 'guest' && (mic.kind !== 'phone' || !peer.deviceId || mic.deviceId !== peer.deviceId))
		return { broadcast: [], reply: { type: 'error', message: 'That is not your mic.' } };
	const scoring = context.scoring;
	if (!scoring) return { broadcast: [] };
	switch (message.type) {
		case 'pitchFrames':
			scoring.frames(state, message);
			return { broadcast: [] };
		case 'checkDelay':
			return { broadcast: [scoring.planCheck(mic.id, context.now)] };
		case 'delayHeard': {
			const result = scoring.heard(message, context.now);
			if (!result) return { broadcast: [], reply: { type: 'error', message: 'That delay check ran out of time. Try again.' } };
			if (result.delay === null)
				return {
					broadcast: [],
					reply: { type: 'error', message: `Heard ${result.heard} of 4 beeps. Try again somewhere quieter, or tap along.` }
				};
			const delay = Math.round(result.delay * 1000) / 1000;
			const next = { ...state, mics: state.mics.map((m) => (m.id === mic.id ? { ...m, delay } : m)) };
			return { state: next, broadcast: [{ type: 'state', state: next, listeners: context.listeners, serverTime: context.now }] };
		}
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
