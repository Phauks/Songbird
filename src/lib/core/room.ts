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
	type RoomState
} from './queue.ts';

export type Outcome =
	| { kind: 'state'; state: RoomState }
	| { kind: 'broadcast-only' }
	| { kind: 'error'; message: string };

/**
 * Applies one message to the room. Pure, so the Durable Object and the tests share it.
 * `sender` is the guest's name for guests, used so a guest can only remove their own songs.
 */
export function applyMessage(
	state: RoomState,
	message: ClientMessage,
	role: Role,
	context: { now: number; newId: () => string; sender?: string }
): Outcome {
	if (!ALLOWED[role].includes(message.type)) return { kind: 'error', message: 'Not allowed from this screen.' };
	switch (message.type) {
		case 'enqueue': {
			const { song } = message;
			const singer = normalizeName(message.singer);
			if (!singer) return { kind: 'error', message: 'Add your name first.' };
			if (state.queue.length >= MAX_QUEUE) return { kind: 'error', message: 'The queue is full.' };
			const queue = fairInsert(state.queue, { id: context.newId(), song, singer, addedAt: context.now });
			return { kind: 'state', state: { ...state, queue } };
		}
		case 'remove': {
			const entry = state.queue.find((item) => item.id === message.entryId);
			if (!entry) return { kind: 'error', message: 'That song is no longer in the queue.' };
			if (role === 'guest' && !(context.sender && sameSinger(context.sender, entry.singer)))
				return { kind: 'error', message: 'You can only remove your own songs.' };
			return { kind: 'state', state: { ...state, queue: removeEntry(state.queue, message.entryId) } };
		}
		case 'move':
			return { kind: 'state', state: { ...state, queue: moveEntry(state.queue, message.entryId, message.toIndex) } };
		case 'next':
			return { kind: 'state', state: advance(state) };
		case 'stop':
			return {
				kind: 'state',
				state: state.nowPlaying
					? { ...state, nowPlaying: null, history: [state.nowPlaying, ...state.history].slice(0, MAX_HISTORY) }
					: state
			};
		case 'react':
			return { kind: 'broadcast-only' };
	}
}
