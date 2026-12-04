// What a song row can do, for the host screen and for guests (approved "Add menu and browsing"
// mockup, Trevor 2026-12-04: "the + just adds normally to queue, ... can also be add to front of
// queue"; and "I want to just press add and it adds to queue. We should leave assigning of
// singers later, or have it automatically just select it from whoever added it"). The host's
// + adds with no singer yet, picked later in the queue row's menu; a guest's Sing adds it for them.
import { sameSinger } from '#lib/core/room/queue.ts';
import { songKey } from '#lib/core/songs/library.ts';
import type { Song } from '#lib/core/songs/songs.ts';
import type { RoomConnection } from '#lib/client/room.svelte.ts';
import { preview } from '#lib/client/preview.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

export interface SongActions {
	/** The host screen: + adds, and the menu can add to the front of the queue. */
	host: boolean;
	add(song: Song, front?: boolean): void;
	liked(song: Song): boolean;
	like(song: Song, on: boolean): void;
}

function sameSong(a: Song, b: Song): boolean {
	return a.id === b.id || (!!a.isrc && a.isrc === b.isrc) || songKey(a) === songKey(b);
}

/** The host's rows. `notice` shows a short line after each change. */
export function hostActions(room: () => RoomConnection | null, notice: (text: string) => void): SongActions {
	return {
		host: true,
		add(song, front = false) {
			const connection = room();
			if (!connection) return;
			preview.stop();
			connection.send({ type: 'enqueue', song, singer: '', ...(front ? { front: true } : {}) });
			notice(front ? m.song_added_front({ title: song.title }) : m.song_added({ title: song.title }));
		},
		liked(song) {
			return !!room()?.library?.favorites.some((favorite) => sameSong(favorite.song, song));
		},
		like(song, on) {
			const connection = room();
			if (!connection) return;
			if (on) connection.send({ type: 'favorite', song, on: true });
			else connection.send({ type: 'unfavorite', key: songKey(song) });
			notice(on ? m.song_liked({ title: song.title }) : m.song_unliked({ title: song.title }));
		}
	};
}

/** A guest's rows: Sing adds the song for this person; hearts are their own. */
export function guestActions(room: () => RoomConnection | null, name: () => string, notice: (text: string) => void): SongActions {
	return {
		host: false,
		add(song) {
			const connection = room();
			if (!connection) return;
			preview.stop();
			connection.send({ type: 'enqueue', song, singer: name() });
			notice(m.phone_added({ title: song.title }));
		},
		liked(song) {
			return !!room()?.library?.favorites.some((favorite) => sameSong(favorite.song, song) && favorite.by.some((other) => sameSinger(other, name())));
		},
		like(song, on) {
			room()?.send({ type: 'favorite', song, on });
			notice(on ? m.phone_favorite_added({ title: song.title }) : m.phone_favorite_removed({ title: song.title }));
		}
	};
}
