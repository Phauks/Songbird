// What a song row can do, for the host screen and for guests (approved "Add menu and browsing"
// mockup, Trevor 2026-12-04: "the + just adds normally to queue, ... can also be add to front of
// queue"; and "I want to just press add and it adds to queue. We should leave assigning of
// singers later, or have it automatically just select it from whoever added it"). The host's
// + adds with no singer yet, picked later in the queue row's menu; a guest's + adds it for them.
// No note after adding or liking: the + turns into a check while the song is in the queue, and
// the heart fills while it is liked, wherever the song shows (Trevor, 2026-12-05: "change the +
// to a check and keep it a check in other potential searches. load checkmarks if in queue"; "we
// don't need this inline confirmation, If liked, show it as liked"). A tap on the check takes the
// song back out (Trevor, 2026-12-05: "allow clicking a checkmarked "added to queue" song to
// uncheckmark it"): the host any entry of it, a guest only one their device added (the room's own
// rule for remove, core/room/queue.ts ownsEntry). Adding never stops a preview that is playing
// (Trevor, 2026-12-09: adding a song to the queue must not stop its preview).
import { entryToTakeBack, sameSinger, type QueueEntry } from '#lib/core/room/queue.ts';
import { songKey } from '#lib/core/songs/library.ts';
import type { Song } from '#lib/core/songs/songs.ts';
import type { RoomConnection } from '#lib/client/room.svelte.ts';
import { preview } from '#lib/client/preview.svelte.ts';
import { deviceLikes } from '#lib/client/likes.svelte.ts';

export interface SongActions {
	/** The host screen: + adds, and the menu can add to the front of the queue. */
	host: boolean;
	add(song: Song, front?: boolean): void;
	/** In the queue: the host sees any entry, a guest only the songs they sing. */
	queued(song: Song): boolean;
	/** A tap on the check can take the song back out: any entry on the host screen, a guest's own. */
	removable(song: Song): boolean;
	/** Takes the newest such entry of the song out of the queue. */
	remove(song: Song): void;
	liked(song: Song): boolean;
	like(song: Song, on: boolean): void;
	/** How many songs this person has liked: the host's library, or a guest's own device. */
	likedCount(): number;
}

export function sameSong(a: Song, b: Song): boolean {
	return a.id === b.id || (!!a.isrc && a.isrc === b.isrc) || songKey(a) === songKey(b);
}

/** The host's rows. */
export function hostActions(room: () => RoomConnection | null): SongActions {
	const queued = (song: Song) => !!room()?.state?.queue.some((entry) => sameSong(entry.song, song));
	return {
		host: true,
		add(song, front = false) {
			const connection = room();
			if (!connection) return;
			preview.added(song.id);
			connection.send({ type: 'enqueue', song, singer: '', ...(front ? { front: true } : {}) });
		},
		queued,
		removable: queued,
		remove(song) {
			const connection = room();
			const entry = entryToTakeBack(connection?.state?.queue ?? [], (e) => sameSong(e.song, song));
			if (connection && entry) connection.send({ type: 'remove', entryId: entry.id });
		},
		liked(song) {
			return !!room()?.library?.favorites.some((favorite) => sameSong(favorite.song, song));
		},
		like(song, on) {
			const connection = room();
			if (!connection) return;
			if (on) connection.send({ type: 'favorite', song, on: true });
			else connection.send({ type: 'unfavorite', key: songKey(song) });
		},
		likedCount() {
			return room()?.library?.favorites.length ?? 0;
		}
	};
}

/**
 * A guest's rows: + adds the song for this person; checks and hearts are their own. A guest's
 * likes are kept on their own device and the room never hears of them (likes.svelte.ts; Trevor,
 * 2026-12-05: a guest's heart saves on their own device, never the host's).
 */
export function guestActions(room: () => RoomConnection | null, name: () => string, device: () => string): SongActions {
	const own = (song: Song) =>
		entryToTakeBack(room()?.state?.queue ?? [], (entry) => sameSong(entry.song, song), { name: name(), deviceId: device() });
	return {
		host: false,
		add(song) {
			const connection = room();
			if (!connection) return;
			preview.added(song.id);
			connection.send({ type: 'enqueue', song, singer: name() });
		},
		queued(song) {
			return !!room()?.state?.queue.some((entry) => sameSong(entry.song, song) && singsIn(entry, name()));
		},
		removable(song) {
			return !!own(song);
		},
		remove(song) {
			const entry = own(song);
			if (entry) room()?.send({ type: 'remove', entryId: entry.id });
		},
		liked(song) {
			return deviceLikes.liked(song);
		},
		like(song, on) {
			deviceLikes.like(song, on);
		},
		likedCount() {
			return deviceLikes.list.length;
		}
	};
}

/** This person sings the entry, as the lead or a partner. */
function singsIn(entry: QueueEntry, name: string): boolean {
	return !!name && (sameSinger(entry.singer, name) || !!entry.partners?.some((partner) => sameSinger(partner, name)));
}
