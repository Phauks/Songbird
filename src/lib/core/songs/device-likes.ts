/**
 * A guest's Liked songs, kept on the guest's own device and nowhere else (Trevor, 2026-12-05:
 * liked songs are per user; a guest's heart saves on their own device, never the host's). The
 * host's Liked songs are in the host's library (library.ts); the room never hears of a guest's.
 *
 * The device keeps what the library keeps of a song (`saveSong`: title, artist, length, ISRC and
 * the catalogue id, no art), so a like made in one room shows in the next room joined from this
 * device. Pure TypeScript: the screen part that reads and writes the device's storage is
 * src/lib/client/likes.svelte.ts.
 */
import { saveSong, songKey, songOf, type SavedSong } from './library.ts';
import type { Song } from './songs.ts';

/** One liked song, newest first in the list. */
export interface DeviceLike {
	song: SavedSong;
	at: number;
}

/** Where a device keeps its likes. */
export const DEVICE_LIKES_KEY = 'songbird:likes';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isColor = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

function readSaved(value: unknown): SavedSong | null {
	if (!isRecord(value)) return null;
	const { key, catalogId, title, artist, duration, colors, isrc } = value;
	if (typeof key !== 'string' || typeof catalogId !== 'string' || typeof title !== 'string' || typeof artist !== 'string') return null;
	if (typeof duration !== 'number' || !Array.isArray(colors) || colors.length !== 2 || !colors.every(isColor)) return null;
	const saved: SavedSong = { key, catalogId, title, artist, duration, colors: [colors[0], colors[1]] };
	if (typeof isrc === 'string') saved.isrc = isrc;
	return saved;
}

/** Reads what a device kept, loosely: anything malformed is dropped, and a song is kept once. */
export function readDeviceLikes(text: string | null | undefined): DeviceLike[] {
	let data: unknown;
	try {
		data = JSON.parse(text ?? '');
	} catch {
		return [];
	}
	if (!Array.isArray(data)) return [];
	const seen = new Set<string>();
	const likes: DeviceLike[] = [];
	for (const item of data) {
		const song = isRecord(item) ? readSaved(item.song) : null;
		if (!song || seen.has(song.key) || !isRecord(item) || typeof item.at !== 'number') continue;
		seen.add(song.key);
		likes.push({ song, at: item.at });
	}
	return likes;
}

/** The text a device keeps. */
export function writeDeviceLikes(likes: readonly DeviceLike[]): string {
	return JSON.stringify(likes);
}

/** Whether the device likes this song (the library's own rule for "the same song": ISRC, else title and artist). */
export function isDeviceLiked(likes: readonly DeviceLike[], song: Song): boolean {
	const key = songKey(song);
	return likes.some((like) => like.song.key === key);
}

/** Likes or unlikes a song. A new like goes first; a song already liked keeps its place. */
export function setDeviceLike(likes: readonly DeviceLike[], song: Song, on: boolean, now: number): DeviceLike[] {
	const key = songKey(song);
	const has = likes.some((like) => like.song.key === key);
	if (on) return has ? [...likes] : [{ song: saveSong(song), at: now }, ...likes];
	return has ? likes.filter((like) => like.song.key !== key) : [...likes];
}

/** The liked songs as songs a row can show and the queue can take. They carry no art; screens look that up. */
export function likedSongs(likes: readonly DeviceLike[]): Song[] {
	return likes.map((like) => songOf(like.song));
}
