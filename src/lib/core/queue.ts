import type { Song } from './songs.ts';

/** One request in the queue: a song and who will sing it. */
export interface QueueEntry {
	id: string;
	song: Song;
	singer: string;
	/**
	 * The singer's turn number when this entry was added: 0 for their first song in the queue,
	 * 1 for their second, and so on. Fair rotation orders entries by it.
	 */
	round: number;
	addedAt: number;
}

export interface RoomState {
	code: string;
	nowPlaying: QueueEntry | null;
	queue: QueueEntry[];
	/** Songs already sung tonight, newest first. */
	history: QueueEntry[];
}

export const MAX_QUEUE = 100;
export const MAX_HISTORY = 50;
export const MAX_NAME_LENGTH = 24;

export function emptyRoom(code: string): RoomState {
	return { code, nowPlaying: null, queue: [], history: [] };
}

/** Singer names compare without case or extra spaces, so "Ana" and " ana " are one singer. */
export function sameSinger(a: string, b: string): boolean {
	return normalizeName(a).toLowerCase() === normalizeName(b).toLowerCase();
}

export function normalizeName(name: string): string {
	return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

/**
 * Fair rotation: a singer's second song waits until everyone queued so far has had a first
 * song, their third until everyone has had a second, and so on. A new entry goes after the last
 * entry whose round is the same or lower, so earlier requests in a round keep their place.
 */
export function fairInsert(queue: readonly QueueEntry[], entry: Omit<QueueEntry, 'round'>): QueueEntry[] {
	const round = queue.filter((other) => sameSinger(other.singer, entry.singer)).length;
	const placed: QueueEntry = { ...entry, round };
	let index = queue.length;
	while (index > 0 && queue[index - 1].round > round) index--;
	return [...queue.slice(0, index), placed, ...queue.slice(index)];
}

/** Moves an entry to a new position. A manual move is the host's call, so rounds are not touched. */
export function moveEntry(queue: readonly QueueEntry[], id: string, toIndex: number): QueueEntry[] {
	const from = queue.findIndex((entry) => entry.id === id);
	if (from === -1) return [...queue];
	const next = [...queue];
	const [entry] = next.splice(from, 1);
	const target = Math.max(0, Math.min(toIndex, next.length));
	next.splice(target, 0, entry);
	return next;
}

/** Removes an entry and lowers the round of that singer's later entries, so they move up fairly. */
export function removeEntry(queue: readonly QueueEntry[], id: string): QueueEntry[] {
	const removed = queue.find((entry) => entry.id === id);
	if (!removed) return [...queue];
	return queue
		.filter((entry) => entry.id !== id)
		.map((entry) =>
			sameSinger(entry.singer, removed.singer) && entry.round > removed.round
				? { ...entry, round: entry.round - 1 }
				: entry
		);
}

/** Starts the next song: the current one goes to history and every waiting round drops by one for its singer. */
export function advance(state: RoomState): RoomState {
	const history = state.nowPlaying
		? [state.nowPlaying, ...state.history].slice(0, MAX_HISTORY)
		: state.history;
	const [next, ...rest] = state.queue;
	if (!next) return { ...state, nowPlaying: null, history };
	const queue = rest.map((entry) =>
		sameSinger(entry.singer, next.singer) ? { ...entry, round: Math.max(0, entry.round - 1) } : entry
	);
	return { ...state, nowPlaying: next, queue, history };
}

/** Seconds until an entry starts, counting the rest of the current song as half its length. */
export function secondsUntil(state: RoomState, id: string): number | null {
	const index = state.queue.findIndex((entry) => entry.id === id);
	if (index === -1) return null;
	const current = state.nowPlaying ? state.nowPlaying.song.duration / 2 : 0;
	return state.queue.slice(0, index).reduce((total, entry) => total + entry.song.duration, current);
}
