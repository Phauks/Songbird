import { removeEntry, type RoomState } from './queue.ts';

/**
 * The phones in the room, for the host's list with Remove and Block (host screen navigation
 * thread, 2026-12-04). One row per phone: a phone with two tabs open is one phone.
 */
export interface PhoneInfo {
	deviceId: string;
	/** The name the guest joined with; empty before they give one. */
	name: string;
	/** Server ms when this phone first connected tonight (its earliest open socket). */
	joinedAt: number;
}

/** What the room server knows about each open guest socket. */
export interface GuestSocket {
	deviceId?: string;
	name?: string;
	joinedAt: number;
}

/** The phone list from the open guest sockets, earliest first. Sockets with no device id are left out. */
export function phoneList(sockets: readonly GuestSocket[]): PhoneInfo[] {
	const byDevice = new Map<string, PhoneInfo>();
	for (const socket of sockets) {
		if (!socket.deviceId) continue;
		const known = byDevice.get(socket.deviceId);
		if (!known) byDevice.set(socket.deviceId, { deviceId: socket.deviceId, name: socket.name ?? '', joinedAt: socket.joinedAt });
		else {
			if (socket.joinedAt < known.joinedAt) known.joinedAt = socket.joinedAt;
			if (!known.name && socket.name) known.name = socket.name;
		}
	}
	return [...byDevice.values()].sort((a, b) => a.joinedAt - b.joinedAt);
}

/** The queue without the songs one phone added or took. The song on stage stays. */
export function dropPhoneSongs(state: RoomState, deviceId: string): RoomState {
	const gone = state.queue.filter((entry) => entry.deviceId === deviceId);
	if (!gone.length) return state;
	let queue = state.queue;
	for (const entry of gone) queue = removeEntry(queue, entry.id);
	const ids = new Set(gone.map((entry) => entry.id));
	return { ...state, queue, challenges: state.challenges.filter((c) => !ids.has(c.entryId)) };
}

/** Phones the host blocked tonight are kept by device id; this many at most. */
export const MAX_BLOCKED = 200;

/** The block list with one more phone, newest last, at most MAX_BLOCKED long. */
export function withBlocked(blocked: readonly string[], deviceId: string): string[] {
	return [...blocked.filter((id) => id !== deviceId), deviceId].slice(-MAX_BLOCKED);
}

/** One row of the host's phone list: the phone, what it is doing and how many songs it queued. */
export interface PhoneRow extends PhoneInfo {
	/** The song on stage came from this phone. */
	singing: boolean;
	/** Songs this phone added that are waiting in the queue. */
	queued: number;
}

/** The host's phone list, newest first (approved phones list mockup, 2026-12-04). */
export function phoneRows(phones: readonly PhoneInfo[], state: Pick<RoomState, 'queue' | 'nowPlaying'>): PhoneRow[] {
	return phones
		.map((phone) => ({
			...phone,
			singing: !!phone.deviceId && state.nowPlaying?.deviceId === phone.deviceId,
			queued: state.queue.filter((entry) => entry.deviceId === phone.deviceId).length
		}))
		.sort((a, b) => b.joinedAt - a.joinedAt);
}
