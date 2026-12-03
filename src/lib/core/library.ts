/**
 * Favorites and song history that last between nights (Trevor, 2026-12-03: "add favorites and
 * history ... you can show who added it at least").
 *
 * The library is kept apart from the room (its own file, behind the LibraryStore port), so a
 * fresh room or a new room code never loses it. It keeps as little catalogue data as it can:
 * title, artist, length, ISRC and the catalogue id, never album art or other Deezer fields
 * (Trevor's choice after Deezer's developer terms of 27 Oct 2026 forbade local copies). Art is
 * looked up again when a song is shown.
 */
import { applyMessage } from './room.ts';
import { normalizeName, sameSinger, singersOf, type QueueEntry, type RoomState } from './queue.ts';
import type { Role } from './protocol.ts';
import { parseSong } from './protocol.ts';
import type { Song } from './songs.ts';

/** The part of a song the library keeps. */
export interface SavedSong {
	/** `isrc:<ISRC>` when the catalogue gave one, so the same recording from two catalogues is one song. */
	key: string;
	/** The catalogue id it was picked from ("deezer:123"), for looking it up again and for its song package. */
	catalogId: string;
	title: string;
	artist: string;
	duration: number;
	isrc?: string;
	colors: readonly [string, string];
}

export interface Favorite {
	key: string;
	/** Who added it first, then anyone else who hearted it. */
	by: string[];
	at: number;
}

export interface SungEntry {
	key: string;
	/** Main singer first, then partners. */
	singers: string[];
	/** Who put it in the queue, when known. */
	addedBy?: string;
	at: number;
}

/** One evening of singing. A new night starts after NIGHT_GAP_MS with nothing sung. */
export interface Night {
	id: string;
	startedAt: number;
	lastAt: number;
	/** Newest first. */
	sung: SungEntry[];
}

export interface Library {
	v: 1;
	songs: Record<string, SavedSong>;
	/** Newest first. */
	favorites: Favorite[];
	/** Newest first. */
	nights: Night[];
	/** "Get favorites ready ahead of time" on the admin screen. */
	prepareAhead: boolean;
}

export const NIGHT_GAP_MS = 6 * 60 * 60 * 1000;
/** A song stopped sooner than this was a skip, not a performance, and is not recorded. */
export const MIN_SUNG_SECONDS = 30;
export const MAX_FAVORITES = 500;
export const MAX_NIGHTS = 200;
export const MAX_SUNG_PER_NIGHT = 200;
/** How many past nights the screens are sent; older ones stay in the file. */
export const NIGHTS_SHOWN = 30;

export function emptyLibrary(): Library {
	return { v: 1, songs: {}, favorites: [], nights: [], prepareAhead: false };
}

export function songKey(song: Pick<Song, 'id' | 'isrc'>): string {
	return song.isrc ? `isrc:${song.isrc.toUpperCase()}` : song.id;
}

export function saveSong(song: Song): SavedSong {
	const saved: SavedSong = {
		key: songKey(song),
		catalogId: song.id,
		title: song.title,
		artist: song.artist,
		duration: song.duration,
		colors: song.colors
	};
	if (song.isrc) saved.isrc = song.isrc.toUpperCase();
	return saved;
}

/** A Song the queue can take, from what the library kept. It has no art; screens look that up. */
export function songOf(saved: SavedSong): Song {
	const song: Song = {
		id: saved.catalogId,
		title: saved.title,
		artist: saved.artist,
		duration: saved.duration,
		colors: saved.colors
	};
	if (saved.isrc) song.isrc = saved.isrc;
	return song;
}

function withSong(library: Library, song: Song): Library {
	const saved = saveSong(song);
	return { ...library, songs: { ...library.songs, [saved.key]: saved } };
}

/** Drops saved songs that no favorite or night refers to any more. */
function prune(library: Library): Library {
	const used = new Set<string>(library.favorites.map((favorite) => favorite.key));
	for (const night of library.nights) for (const entry of night.sung) used.add(entry.key);
	const songs: Record<string, SavedSong> = {};
	for (const key of used) if (library.songs[key]) songs[key] = library.songs[key];
	return { ...library, songs };
}

export function isFavorite(library: Library, song: Pick<Song, 'id' | 'isrc'>): boolean {
	const key = songKey(song);
	return library.favorites.some((favorite) => favorite.key === key);
}

/**
 * Hearts or un-hearts a song for one person. Everyone shares one list; each favorite keeps who
 * added it and who else likes it. Un-hearting removes only that person; the song leaves the
 * list when nobody likes it any more.
 */
export function setFavorite(library: Library, song: Song, name: string, on: boolean, now: number): Library {
	const who = normalizeName(name);
	if (!who) return library;
	const key = songKey(song);
	const existing = library.favorites.find((favorite) => favorite.key === key);
	if (on) {
		if (existing?.by.some((other) => sameSinger(other, who))) return library;
		const favorites = existing
			? library.favorites.map((favorite) => (favorite.key === key ? { ...favorite, by: [...favorite.by, who] } : favorite))
			: [{ key, by: [who], at: now }, ...library.favorites].slice(0, MAX_FAVORITES);
		return prune({ ...withSong(library, song), favorites });
	}
	if (!existing) return library;
	const by = existing.by.filter((other) => !sameSinger(other, who));
	const favorites = by.length
		? library.favorites.map((favorite) => (favorite.key === key ? { ...favorite, by } : favorite))
		: library.favorites.filter((favorite) => favorite.key !== key);
	return prune({ ...library, favorites });
}

/** The host takes a song off the list for everyone. */
export function removeFavorite(library: Library, key: string): Library {
	return prune({ ...library, favorites: library.favorites.filter((favorite) => favorite.key !== key) });
}

/** Records one song that was sung, in tonight's night or a new one. */
export function recordSung(library: Library, entry: QueueEntry, now: number): Library {
	const sung: SungEntry = { key: songKey(entry.song), singers: singersOf(entry), at: now };
	if (entry.addedBy) sung.addedBy = entry.addedBy;
	const [latest, ...older] = library.nights;
	const nights =
		latest && now - latest.lastAt < NIGHT_GAP_MS
			? [{ ...latest, lastAt: now, sung: [sung, ...latest.sung].slice(0, MAX_SUNG_PER_NIGHT) }, ...older]
			: [{ id: `night-${now}`, startedAt: now, lastAt: now, sung: [sung] }, ...library.nights].slice(0, MAX_NIGHTS);
	return prune({ ...withSong(library, entry.song), nights });
}

/**
 * The songs that left the stage between two room states and were sung long enough to count.
 * The room moves a finished song into `history` (`advance` and `stop`), so anything in the new
 * history that was not in the old one has just left the stage.
 */
export function songsThatLeftStage(before: RoomState, after: RoomState, now: number): QueueEntry[] {
	const seen = new Set(before.history.map((entry) => entry.id));
	return after.history.filter((entry) => {
		if (seen.has(entry.id)) return false;
		if (before.nowPlaying?.id !== entry.id || !before.playback) return true;
		const until = before.playback.pausedAt ?? now;
		return (until - before.playback.startedAt) / 1000 >= MIN_SUNG_SECONDS;
	});
}

/** Records every song that just left the stage. */
export function recordChange(library: Library, before: RoomState, after: RoomState, now: number): Library {
	return songsThatLeftStage(before, after, now).reduce((next, entry) => recordSung(next, entry, now), library);
}

/**
 * Favorites that still need preparing (download and stems), newest first, for the song
 * preparation queue to work through when nothing queued for tonight is waiting.
 */
export function songsToPrepare(library: Library, isPrepared: (song: Song) => boolean): Song[] {
	if (!library.prepareAhead) return [];
	return library.favorites
		.map((favorite) => library.songs[favorite.key])
		.filter((saved): saved is SavedSong => !!saved)
		.map(songOf)
		.filter((song) => !isPrepared(song));
}

// What the screens are sent.

export interface FavoriteView {
	song: Song;
	by: string[];
	at: number;
	ready: boolean;
}

export interface SungView {
	song: Song;
	singers: string[];
	addedBy?: string;
	at: number;
}

export interface NightView {
	id: string;
	startedAt: number;
	/** Newest first. */
	sung: SungView[];
}

export interface LibraryView {
	favorites: FavoriteView[];
	nights: NightView[];
	prepareAhead: boolean;
}

export function libraryView(library: Library, isPrepared: (song: Song) => boolean = () => false): LibraryView {
	const song = (key: string) => {
		const saved = library.songs[key];
		return saved ? songOf(saved) : null;
	};
	return {
		favorites: library.favorites.flatMap((favorite) => {
			const found = song(favorite.key);
			return found ? [{ song: found, by: favorite.by, at: favorite.at, ready: isPrepared(found) }] : [];
		}),
		nights: library.nights.slice(0, NIGHTS_SHOWN).map((night) => ({
			id: night.id,
			startedAt: night.startedAt,
			sung: night.sung.flatMap((entry) => {
				const found = song(entry.key);
				if (!found) return [];
				const view: SungView = { song: found, singers: entry.singers, at: entry.at };
				if (entry.addedBy) view.addedBy = entry.addedBy;
				return [view];
			})
		})),
		prepareAhead: library.prepareAhead
	};
}

/** Favorites one person added or liked. */
export function favoritesOf(view: LibraryView, name: string): FavoriteView[] {
	return view.favorites.filter((favorite) => favorite.by.some((other) => sameSinger(other, name)));
}

/** Every song sung on any night, newest first, optionally only those a person sang in. */
export function sungBefore(view: LibraryView, name?: string): { night: NightView; entry: SungView }[] {
	return view.nights.flatMap((night) =>
		night.sung
			.filter((entry) => !name || entry.singers.some((singer) => sameSinger(singer, name)))
			.map((entry) => ({ night, entry }))
	);
}

// Messages.

export type LibraryMessage =
	| { type: 'favorite'; song: Song; on: boolean }
	| { type: 'unfavorite'; key: string }
	| { type: 'queueNight'; nightId: string }
	| { type: 'prepareAhead'; on: boolean };

export const LIBRARY_ALLOWED: Record<Role, readonly LibraryMessage['type'][]> = {
	stage: [],
	admin: ['favorite', 'unfavorite', 'queueNight', 'prepareAhead'],
	guest: ['favorite']
};

/** Parses a library message; anything else (including room messages) gives null. */
export function parseLibraryMessage(text: string): LibraryMessage | null {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof data !== 'object' || data === null) return null;
	const message = data as Record<string, unknown>;
	const isId = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max;
	switch (message.type) {
		case 'favorite': {
			const song = parseSong(message.song);
			return song && typeof message.on === 'boolean' ? { type: 'favorite', song, on: message.on } : null;
		}
		case 'unfavorite':
			return isId(message.key, 160) ? { type: 'unfavorite', key: message.key as string } : null;
		case 'queueNight':
			return isId(message.nightId, 64) ? { type: 'queueNight', nightId: message.nightId as string } : null;
		case 'prepareAhead':
			return typeof message.on === 'boolean' ? { type: 'prepareAhead', on: message.on } : null;
		default:
			return null;
	}
}

export interface LibraryContext {
	now: number;
	newId: () => string;
	role: Role;
	/** The guest's name; the host's own screen counts as "Host". */
	sender?: string;
}

export type LibraryOutcome =
	| { kind: 'error'; message: string }
	| { kind: 'changed'; library?: Library; room?: RoomState };

/** Applies one library message. Pure, like the room rules. */
export function applyLibraryMessage(
	library: Library,
	room: RoomState,
	message: LibraryMessage,
	context: LibraryContext
): LibraryOutcome {
	if (!LIBRARY_ALLOWED[context.role].includes(message.type)) return { kind: 'error', message: 'Not allowed from this screen.' };
	const who = context.role === 'admin' ? 'Host' : normalizeName(context.sender ?? '');
	switch (message.type) {
		case 'favorite':
			if (!who) return { kind: 'error', message: 'Add your name first.' };
			return { kind: 'changed', library: setFavorite(library, message.song, who, message.on, context.now) };
		case 'unfavorite':
			return { kind: 'changed', library: removeFavorite(library, message.key) };
		case 'prepareAhead':
			return { kind: 'changed', library: { ...library, prepareAhead: message.on } };
		case 'queueNight': {
			const night = library.nights.find((item) => item.id === message.nightId);
			if (!night) return { kind: 'error', message: 'That night is no longer in the history.' };
			let next = room;
			let lastId = '';
			const newId = () => (lastId = context.newId());
			// Oldest first, so the night plays back in its original order.
			for (const entry of [...night.sung].reverse()) {
				const saved = library.songs[entry.key];
				if (!saved) continue;
				const [singer, ...partners] = entry.singers;
				const outcome = applyMessage(next, { type: 'enqueue', song: songOf(saved), singer }, 'admin', {
					now: context.now,
					newId,
					sender: 'Host'
				});
				if (outcome.kind !== 'state') break;
				next = outcome.state;
				if (partners.length) {
					const withPartners = applyMessage(next, { type: 'setSingers', entryId: lastId, singer, partners }, 'admin', {
						now: context.now,
						newId: context.newId
					});
					if (withPartners.kind === 'state') next = withPartners.state;
				}
			}
			if (next === room) return { kind: 'error', message: 'The queue is full.' };
			return { kind: 'changed', room: next };
		}
	}
}

/** Loose check of a saved library file; anything unreadable starts an empty library. */
export function upgradeLibrary(saved: unknown): Library {
	const fresh = emptyLibrary();
	if (typeof saved !== 'object' || saved === null) return fresh;
	const input = saved as Partial<Library>;
	return {
		v: 1,
		songs: typeof input.songs === 'object' && input.songs !== null ? input.songs : {},
		favorites: Array.isArray(input.favorites) ? input.favorites : [],
		nights: Array.isArray(input.nights) ? input.nights : [],
		prepareAhead: input.prepareAhead === true
	};
}

