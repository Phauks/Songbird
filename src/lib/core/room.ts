import type { ClientMessage, Role } from './protocol.ts';
import { ALLOWED } from './protocol.ts';
import {
	advance,
	fairInsert,
	MAX_HISTORY,
	MAX_QUEUE,
	moveEntry,
	normalizeName,
	removeEntry,
	sameSinger,
	sungTonight,
	type RoomState
} from './queue.ts';

export type Outcome =
	| { kind: 'state'; state: RoomState }
	| { kind: 'broadcast-only' }
	| { kind: 'error'; message: string };

export interface MessageContext {
	now: number;
	newId: () => string;
	/** The guest's name, for guests. */
	sender?: string;
	/** A random id the phone keeps, so a guest can remove the songs that phone queued. */
	deviceId?: string;
}

/**
 * Applies one message to the room. Pure, so both servers and the tests share it.
 */
export function applyMessage(state: RoomState, message: ClientMessage, role: Role, context: MessageContext): Outcome {
	if (!ALLOWED[role].includes(message.type)) return { kind: 'error', message: 'Not allowed from this screen.' };
	switch (message.type) {
		case 'enqueue': {
			const { song } = message;
			const singer = normalizeName(message.singer);
			if (!singer) return { kind: 'error', message: 'Add your name first.' };
			if (state.queue.length >= MAX_QUEUE) return { kind: 'error', message: 'The queue is full.' };
			const entry = { id: context.newId(), song, singer, addedAt: context.now, deviceId: context.deviceId };
			const queue = fairInsert(state.queue, entry, sungTonight(state));
			return { kind: 'state', state: { ...state, queue } };
		}
		case 'remove': {
			const entry = state.queue.find((item) => item.id === message.entryId);
			if (!entry) return { kind: 'error', message: 'That song is no longer in the queue.' };
			if (role === 'guest' && !ownsEntry(entry, context))
				return { kind: 'error', message: 'You can only remove your own songs.' };
			return { kind: 'state', state: { ...state, queue: removeEntry(state.queue, message.entryId) } };
		}
		case 'move':
			return { kind: 'state', state: { ...state, queue: moveEntry(state.queue, message.entryId, message.toIndex) } };
		case 'next':
			return { kind: 'state', state: advance(state, context.now) };
		case 'stop':
			return {
				kind: 'state',
				state: state.nowPlaying
					? {
							...state,
							nowPlaying: null,
							playback: null,
							history: [state.nowPlaying, ...state.history].slice(0, MAX_HISTORY)
						}
					: state
			};
		case 'pause':
			if (!state.playback || state.playback.pausedAt !== null) return { kind: 'error', message: 'Nothing is playing.' };
			return { kind: 'state', state: { ...state, playback: { ...state.playback, pausedAt: context.now } } };
		case 'resume': {
			const playback = state.playback;
			if (!playback || playback.pausedAt === null) return { kind: 'error', message: 'Nothing is paused.' };
			// Shift the start forward by the pause, so elapsed time carries on where it stopped.
			const startedAt = playback.startedAt + (context.now - playback.pausedAt);
			return { kind: 'state', state: { ...state, playback: { startedAt, pausedAt: null } } };
		}
		case 'restart':
			if (!state.nowPlaying) return { kind: 'error', message: 'Nothing is playing.' };
			return { kind: 'state', state: { ...state, playback: { startedAt: context.now, pausedAt: null } } };
		case 'display':
			return { kind: 'state', state: { ...state, display: { ...state.display, ...message.display } } };
		case 'mix':
			return { kind: 'state', state: { ...state, mix: { ...state.mix, ...message.mix } } };
		case 'react':
			return { kind: 'broadcast-only' };
	}
}

/** A phone owns an entry it queued; an entry from before device ids falls back to the name. */
function ownsEntry(entry: { singer: string; deviceId?: string }, context: MessageContext): boolean {
	if (entry.deviceId) return entry.deviceId === context.deviceId;
	return !!context.sender && sameSinger(context.sender, entry.singer);
}
