import type { ClientMessage, Role } from './protocol.ts';
import { carryCast } from './parts.ts';
import { ALLOWED } from './protocol.ts';
import {
	advance,
	fairInsert,
	MAX_HISTORY,
	MAX_QUEUE,
	carryMics,
	moveEntry,
	normalizeName,
	removeEntry,
	sameSinger,
	singersOf,
	sungTonight,
	type QueueEntry,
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
		case 'setSingers': {
			const singer = normalizeName(message.singer);
			if (!singer) return { kind: 'error', message: 'Every song needs a singer.' };
			const partners = message.partners
				.map(normalizeName)
				.filter((name, index, all) => name && !sameSinger(name, singer) && all.findIndex((other) => sameSinger(other, name)) === index);
			const change = (entry: QueueEntry): QueueEntry => {
				const cast = carryCast(singersOf(entry), entry.cast, [singer, ...partners]);
				return cast ? { ...entry, singer, partners, cast } : { ...entry, singer, partners };
			};
			if (state.nowPlaying?.id === message.entryId) {
				const nowPlaying = change(state.nowPlaying);
				const mics = carryMics(state.mics, singersOf(state.nowPlaying), singersOf(nowPlaying));
				return { kind: 'state', state: { ...state, nowPlaying, mics } };
			}
			if (!state.queue.some((entry) => entry.id === message.entryId))
				return { kind: 'error', message: 'That song is no longer in the queue.' };
			// The song keeps its place: changing who sings it is the host's call, like a move.
			const queue = state.queue.map((entry) => (entry.id === message.entryId ? change(entry) : entry));
			return { kind: 'state', state: { ...state, queue } };
		}
		case 'setPart': {
			const entry = state.nowPlaying?.id === message.entryId ? state.nowPlaying : state.queue.find((item) => item.id === message.entryId);
			if (!entry) return { kind: 'error', message: 'That song is no longer in the queue.' };
			const names = singersOf(entry);
			const slot = names.findIndex((name) => sameSinger(name, message.singer));
			if (slot === -1) return { kind: 'error', message: 'That person is not singing this song.' };
			// A guest picks only their own part; the host can set anyone's.
			if (role === 'guest' && !(context.sender && sameSinger(context.sender, message.singer)))
				return { kind: 'error', message: 'You can only pick your own part.' };
			const cast = names.map((_, i) => (i === slot ? (message.parts ? [...new Set(message.parts)] : null) : entry.cast?.[i] ?? null));
			const changed = { ...entry, cast };
			if (entry === state.nowPlaying) return { kind: 'state', state: { ...state, nowPlaying: changed } };
			return { kind: 'state', state: { ...state, queue: state.queue.map((item) => (item.id === entry.id ? changed : item)) } };
		}
		case 'assignMic': {
			if (!state.mics.some((mic) => mic.id === message.micId)) return { kind: 'error', message: 'No such microphone.' };
			const singer = message.singer === null ? null : normalizeName(message.singer) || null;
			// One mic per singer, so scores go to the right person: giving someone a mic frees the one they had.
			const mics = state.mics.map((mic) =>
				mic.id === message.micId
					? { ...mic, singer }
					: singer && mic.singer && sameSinger(mic.singer, singer)
						? { ...mic, singer: null }
						: mic
			);
			return { kind: 'state', state: { ...state, mics } };
		}
		case 'swapMics': {
			const a = state.mics.find((mic) => mic.id === message.a);
			const b = state.mics.find((mic) => mic.id === message.b);
			if (!a || !b || a === b) return { kind: 'error', message: 'No such microphone.' };
			const mics = state.mics.map((mic) =>
				mic === a ? { ...mic, singer: b.singer } : mic === b ? { ...mic, singer: a.singer } : mic
			);
			return { kind: 'state', state: { ...state, mics } };
		}
		case 'setMicDelay': {
			if (!state.mics.some((mic) => mic.id === message.micId)) return { kind: 'error', message: 'No such microphone.' };
			const mics = state.mics.map((mic) => (mic.id === message.micId ? { ...mic, delay: message.delay } : mic));
			return { kind: 'state', state: { ...state, mics } };
		}
		case 'react':
			return { kind: 'broadcast-only' };
	}
}

/** A phone owns an entry it queued; an entry from before device ids falls back to the name. */
function ownsEntry(entry: { singer: string; deviceId?: string }, context: MessageContext): boolean {
	if (entry.deviceId) return entry.deviceId === context.deviceId;
	return !!context.sender && sameSinger(context.sender, entry.singer);
}
