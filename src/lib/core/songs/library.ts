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
import { applyMessage } from '../room/room.ts';
import type { RoomErrorReason } from '../room/room-errors.ts';
import { normalizeName, sameSinger, singersOf, type QueueEntry, type RoomState } from '../room/queue.ts';
import type { Role } from '../room/protocol.ts';
import { parseSong } from '../room/protocol.ts';
import { songKey, type Song } from './songs.ts';
import {
	addToPlaylist,
	deletePlaylist,
	makePlaylist,
	parseCover,
	pickOne,
	playlistKeys,
	removeFromPlaylist,
	renamePlaylist,
	describePlaylist,
	MAX_PLAYLIST_DESCRIPTION,
	setPlaylistCover,
	upgradePlaylists,
	MAX_PLAYLIST_NAME,
	type Playlist,
	type PlaylistChange,
	type PlaylistCover
} from './playlists.ts';

export { songKey };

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
	/** Cheers guests sent during the song. */
	cheers?: number;
	/** The score, when scoring was on. */
	score?: number;
	/** Sung as a guest in another host's room, and kept here because the singer was signed in (Trevor, 2026-12-11). */
	away?: true;
}

/** What else the room knows about a song when it leaves the stage. */
export interface SungExtras {
	cheers?: number;
	score?: number;
	/** The song goes into a signed-in guest's own History, not the host's. */
	away?: boolean;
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
	/** The night whose recap the TV and phones show now, or null. */
	recap: string | null;
	/** The last night that got a recap, so the automatic one shows only once. */
	recapped: string | null;
	/** Playlists (playlists.ts), in the order they were made. */
	playlists: Playlist[];
}

export const NIGHT_GAP_MS = 6 * 60 * 60 * 1000;
/** A song stopped sooner than this was a skip, not a performance, and is not recorded. */
export const MIN_SUNG_SECONDS = 30;
// Sessions and the songs sung in them have no cap: History keeps everything (Trevor, 2026-12-05:
// "why only 50? why a limit?"). The relay saves the library in pieces (relay/src/host.ts), so one
// storage value does not bound it.
/** The recap shows by itself after this long with nothing playing or queued. */
export const AUTO_RECAP_MS = 60 * 60 * 1000;

export function emptyLibrary(): Library {
	return { v: 1, songs: {}, favorites: [], nights: [], recap: null, recapped: null, playlists: [] };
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

/** Drops saved songs that no favorite, night or playlist refers to any more. */
function prune(library: Library): Library {
	const used = new Set<string>([...library.favorites.map((favorite) => favorite.key), ...playlistKeys(library.playlists)]);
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
 * Hearts or un-hearts a song in the host's Liked songs. Only the host's screen sends this: a
 * guest's likes are kept on the guest's own device (device-likes.ts; Trevor, 2026-12-05). Each
 * favorite keeps who liked it; the song leaves the list when nobody does any more. The list has
 * no limit (Trevor, 2026-12-05: "why a limit?"): only the host adds to it, and it once dropped
 * the oldest like without a word when the 501st was made.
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
			: [{ key, by: [who], at: now }, ...library.favorites];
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
export function recordSung(library: Library, entry: QueueEntry, now: number, extras: SungExtras = {}): Library {
	const sung: SungEntry = { key: songKey(entry.song), singers: singersOf(entry), at: now };
	if (entry.addedBy) sung.addedBy = entry.addedBy;
	if (extras.cheers) sung.cheers = extras.cheers;
	if (typeof extras.score === 'number') sung.score = extras.score;
	if (extras.away) sung.away = true;
	const [latest, ...older] = library.nights;
	const nights =
		latest && now - latest.lastAt < NIGHT_GAP_MS
			? [{ ...latest, lastAt: now, sung: [sung, ...latest.sung] }, ...older]
			: [{ id: `night-${now}`, startedAt: now, lastAt: now, sung: [sung] }, ...library.nights];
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

/** Records every song that just left the stage. `extrasFor` gives its cheers and score. */
export function recordChange(
	library: Library,
	before: RoomState,
	after: RoomState,
	now: number,
	extrasFor: (entry: QueueEntry) => SungExtras = () => ({})
): Library {
	return songsThatLeftStage(before, after, now).reduce((next, entry) => recordSung(next, entry, now, extrasFor(entry)), library);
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
	cheers?: number;
	score?: number;
	/** Sung as a guest in another host's room (SungEntry.away). */
	away?: true;
}

export interface NightView {
	id: string;
	startedAt: number;
	lastAt: number;
	/** Newest first. */
	sung: SungView[];
}

export interface PlaylistSongView {
	song: Song;
	by: string;
	at: number;
	ready: boolean;
}

export interface PlaylistView {
	id: string;
	name: string;
	by: string;
	at: number;
	cover: PlaylistCover;
	/** A few words about it, when it has any. */
	description?: string;
	songs: PlaylistSongView[];
}

export interface LibraryView {
	favorites: FavoriteView[];
	playlists: PlaylistView[];
	nights: NightView[];
	/** The end-of-night recap to show now, or null. */
	recap: Recap | null;
}

export function libraryView(library: Library, isPrepared: (song: Song) => boolean = () => false): LibraryView {
	const song = (key: string) => {
		const saved = library.songs[key];
		return saved ? songOf(saved) : null;
	};
	const view: LibraryView = {
		favorites: library.favorites.flatMap((favorite) => {
			const found = song(favorite.key);
			return found ? [{ song: found, by: favorite.by, at: favorite.at, ready: isPrepared(found) }] : [];
		}),
		playlists: library.playlists.map((playlist) => ({
			id: playlist.id,
			name: playlist.name,
			by: playlist.by,
			at: playlist.at,
			cover: playlist.cover,
			...(playlist.description ? { description: playlist.description } : {}),
			songs: playlist.songs.flatMap((entry) => {
				const found = song(entry.key);
				return found ? [{ song: found, by: entry.by, at: entry.at, ready: isPrepared(found) }] : [];
			})
		})),
		nights: library.nights.map((night) => ({
			id: night.id,
			startedAt: night.startedAt,
			lastAt: night.lastAt,
			sung: night.sung.flatMap((entry) => {
				const found = song(entry.key);
				if (!found) return [];
				const view: SungView = { song: found, singers: entry.singers, at: entry.at };
				if (entry.addedBy) view.addedBy = entry.addedBy;
				if (entry.cheers) view.cheers = entry.cheers;
				if (typeof entry.score === 'number') view.score = entry.score;
				if (entry.away) view.away = true;
				return [view];
			})
		})),
		recap: null
	};
	const night = library.recap ? view.nights.find((item) => item.id === library.recap) : undefined;
	if (night) view.recap = nightRecap(night);
	return view;
}

/** Favorites one person added or liked. */
export function favoritesOf(view: LibraryView, name: string): FavoriteView[] {
	return view.favorites.filter((favorite) => favorite.by.some((other) => sameSinger(other, name)));
}

/**
 * What one kind of screen gets of the library. The host's screen gets all of it. A guest device
 * gets the playlists (guests save songs to them), History and the recap, never the host's Liked
 * songs: a guest's own likes are on their device. The Soundstage gets the recap, the only part
 * it shows.
 */
export function libraryViewFor(view: LibraryView, role: Role): LibraryView {
	if (role === 'admin') return view;
	if (role === 'guest') return { ...view, favorites: [] };
	return { favorites: [], playlists: [], nights: [], recap: view.recap };
}

/**
 * A change to the library as screens hear it: only the parts that differ, so a like or a saved
 * song does not send History again, and a sung song sends its own session, not every session.
 */
export interface LibraryUpdate {
	favorites?: FavoriteView[];
	playlists?: PlaylistView[];
	/** The id of every session in order, and the sessions that are new or changed. */
	nights?: { order: string[]; changed: NightView[] };
	recap?: Recap | null;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What changed from one view to the next, or null when nothing did. */
export function libraryUpdate(before: LibraryView, after: LibraryView): LibraryUpdate | null {
	const update: LibraryUpdate = {};
	if (!sameJson(before.favorites, after.favorites)) update.favorites = after.favorites;
	if (!sameJson(before.playlists, after.playlists)) update.playlists = after.playlists;
	const old = new Map(before.nights.map((night) => [night.id, night]));
	const changed = after.nights.filter((night) => !sameJson(old.get(night.id), night));
	const order = after.nights.map((night) => night.id);
	if (changed.length || !sameJson(order, before.nights.map((night) => night.id))) update.nights = { order, changed };
	if (!sameJson(before.recap, after.recap)) update.recap = after.recap;
	return Object.keys(update).length ? update : null;
}

/** The view a screen has, with one update applied. A session the screen never got is left out. */
export function applyLibraryUpdate(view: LibraryView, update: LibraryUpdate): LibraryView {
	const next = { ...view };
	if (update.favorites) next.favorites = update.favorites;
	if (update.playlists) next.playlists = update.playlists;
	if (update.nights) {
		const nights = new Map([...view.nights, ...update.nights.changed].map((night) => [night.id, night]));
		next.nights = update.nights.order.flatMap((id) => nights.get(id) ?? []);
	}
	if (update.recap !== undefined) next.recap = update.recap;
	return next;
}

/** An update for one kind of screen (libraryViewFor), or null when none of it is for that screen. */
export function libraryUpdateFor(update: LibraryUpdate, role: Role): LibraryUpdate | null {
	if (role === 'admin') return update;
	const { favorites: _favorites, ...rest } = update;
	const mine: LibraryUpdate = role === 'guest' ? rest : update.recap !== undefined ? { recap: update.recap } : {};
	return Object.keys(mine).length ? mine : null;
}

/** Every song sung on any night, newest first, optionally only those a person sang in. */
export function sungBefore(view: LibraryView, name?: string): { night: NightView; entry: SungView }[] {
	return view.nights.flatMap((night) =>
		night.sung
			.filter((entry) => !name || entry.singers.some((singer) => sameSinger(singer, name)))
			.map((entry) => ({ night, entry }))
	);
}

/**
 * A signed-in person's own sung songs, from their account's History: the songs they sang as a
 * guest in other hosts' rooms, and the songs sung under the account's name in rooms they hosted.
 * Nights with none are left out.
 */
export function ownSung(nights: readonly NightView[], name: string): NightView[] {
	return nights.flatMap((night) => {
		const sung = night.sung.filter((entry) => entry.away || entry.singers.some((singer) => sameSinger(singer, name)));
		return sung.length ? [{ ...night, sung }] : [];
	});
}

// The end-of-night recap.

export interface Recap {
	nightId: string;
	startedAt: number;
	songs: number;
	/** Everyone who sang, in the order they first sang. */
	singers: string[];
	cheers: number;
	/** The highest score, only when scoring was on for at least one song. */
	bestScore: { entry: SungView; score: number } | null;
	/** The song with the most cheers, when anyone cheered. */
	mostCheers: { entry: SungView; cheers: number } | null;
	/** Who sang the most songs, when someone sang at least two; ties go to whoever sang first. */
	mostSongs: { singer: string; songs: number; duets: number } | null;
	/** Oldest first, the order they were sung. */
	sung: SungView[];
}

export function nightRecap(night: NightView): Recap {
	const sung = [...night.sung].reverse();
	const singers: string[] = [];
	const counts = new Map<string, { singer: string; songs: number; duets: number }>();
	let bestScore: Recap['bestScore'] = null;
	let mostCheers: Recap['mostCheers'] = null;
	let cheers = 0;
	for (const entry of sung) {
		cheers += entry.cheers ?? 0;
		if (typeof entry.score === 'number' && (!bestScore || entry.score > bestScore.score)) bestScore = { entry, score: entry.score };
		if (entry.cheers && (!mostCheers || entry.cheers > mostCheers.cheers)) mostCheers = { entry, cheers: entry.cheers };
		for (const singer of entry.singers) {
			const key = normalizeName(singer).toLowerCase();
			if (!counts.has(key)) {
				counts.set(key, { singer, songs: 0, duets: 0 });
				singers.push(singer);
			}
			const count = counts.get(key)!;
			count.songs++;
			if (entry.singers.length > 1) count.duets++;
		}
	}
	let mostSongs: Recap['mostSongs'] = null;
	for (const count of counts.values()) if (count.songs >= 2 && (!mostSongs || count.songs > mostSongs.songs)) mostSongs = count;
	return { nightId: night.id, startedAt: night.startedAt, songs: sung.length, singers, cheers, bestScore, mostCheers, mostSongs, sung };
}

/**
 * Keeps the recap in step with the room: it goes away once a new song starts, and shows by
 * itself after AUTO_RECAP_MS with nothing playing or queued, once per night. The room
 * calls this after each change and once a minute.
 */
export function updateRecap(library: Library, room: RoomState, now: number): Library {
	if (library.recap && room.nowPlaying) return { ...library, recap: null };
	const latest = library.nights[0];
	if (
		!library.recap &&
		latest &&
		library.recapped !== latest.id &&
		!room.nowPlaying &&
		room.queue.length === 0 &&
		now - latest.lastAt >= AUTO_RECAP_MS
	)
		return { ...library, recap: latest.id, recapped: latest.id };
	return library;
}

/** One person's part of a recap: how many songs they sang, their cheers and their best song. */
export function recapFor(recap: Recap, name: string): { songs: number; cheers: number; best: SungView | null } {
	const mine = recap.sung.filter((entry) => entry.singers.some((singer) => sameSinger(singer, name)));
	const best = mine.reduce<SungView | null>((top, entry) => {
		if (!top) return entry;
		if ((entry.score ?? -1) !== (top.score ?? -1)) return (entry.score ?? -1) > (top.score ?? -1) ? entry : top;
		return (entry.cheers ?? 0) > (top.cheers ?? 0) ? entry : top;
	}, null);
	return { songs: mine.length, cheers: mine.reduce((total, entry) => total + (entry.cheers ?? 0), 0), best };
}

// Messages.

export type LibraryMessage =
	| { type: 'favorite'; song: Song; on: boolean }
	| { type: 'unfavorite'; key: string }
	/** Queue again every song sung from one time up to another (a day of History), oldest first. */
	| { type: 'queueSung'; from: number; to: number }
	/** Show the latest night's recap on the TV and phones (on), or put it away (off). */
	| { type: 'recap'; on: boolean }
	/** A new playlist, with a first song when made from a song's Save to playlist. */
	| { type: 'makePlaylist'; name: string; song?: Song }
	| { type: 'renamePlaylist'; playlistId: string; name: string }
	/** The words under a playlist's name; empty takes them away. */
	| { type: 'describePlaylist'; playlistId: string; description: string }
	| { type: 'deletePlaylist'; playlistId: string }
	| { type: 'playlistSong'; playlistId: string; song: Song; on: boolean }
	| { type: 'playlistCover'; playlistId: string; cover: PlaylistCover }
	/** Queue every song of a playlist, or of Liked songs when there is no playlistId, or one at random. */
	| { type: 'queueList'; playlistId?: string; pick: 'all' | 'random' };

export const LIBRARY_ALLOWED: Record<Role, readonly LibraryMessage['type'][]> = {
	stage: [],
	admin: ['favorite', 'unfavorite', 'queueSung', 'recap', 'makePlaylist', 'renamePlaylist', 'describePlaylist', 'deletePlaylist', 'playlistSong', 'playlistCover', 'queueList'],
	// Anyone in the room can make a playlist and save songs to it (Trevor, 2026-12-04). A guest's
	// heart is not here: it saves on the guest's own device (device-likes.ts; Trevor, 2026-12-05).
	guest: ['makePlaylist', 'playlistSong']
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
	// Names are cut to MAX_PLAYLIST_NAME later; this only stops absurd input.
	const isName = (value: unknown) => typeof value === 'string' && value.length <= MAX_PLAYLIST_NAME * 4;
	switch (message.type) {
		case 'favorite': {
			const song = parseSong(message.song);
			return song && typeof message.on === 'boolean' ? { type: 'favorite', song, on: message.on } : null;
		}
		case 'unfavorite':
			return isId(message.key, 160) ? { type: 'unfavorite', key: message.key as string } : null;
		case 'queueSung':
			return typeof message.from === 'number' && typeof message.to === 'number' && Number.isFinite(message.from) && Number.isFinite(message.to) && message.from < message.to
				? { type: 'queueSung', from: message.from, to: message.to }
				: null;
		case 'recap':
			return typeof message.on === 'boolean' ? { type: message.type, on: message.on } : null;
		case 'makePlaylist': {
			if (!isName(message.name)) return null;
			if (message.song === undefined) return { type: 'makePlaylist', name: message.name as string };
			const song = parseSong(message.song);
			return song ? { type: 'makePlaylist', name: message.name as string, song } : null;
		}
		case 'renamePlaylist':
			return isId(message.playlistId, 64) && isName(message.name) ? { type: 'renamePlaylist', playlistId: message.playlistId as string, name: message.name as string } : null;
		case 'describePlaylist':
			// Cut to MAX_PLAYLIST_DESCRIPTION later; this only stops absurd input.
			return isId(message.playlistId, 64) && typeof message.description === 'string' && message.description.length <= MAX_PLAYLIST_DESCRIPTION * 4
				? { type: 'describePlaylist', playlistId: message.playlistId as string, description: message.description }
				: null;
		case 'deletePlaylist':
			return isId(message.playlistId, 64) ? { type: 'deletePlaylist', playlistId: message.playlistId as string } : null;
		case 'playlistSong': {
			const song = parseSong(message.song);
			return song && isId(message.playlistId, 64) && typeof message.on === 'boolean'
				? { type: 'playlistSong', playlistId: message.playlistId as string, song, on: message.on }
				: null;
		}
		case 'playlistCover': {
			const cover = parseCover(message.cover);
			return cover && isId(message.playlistId, 64) ? { type: 'playlistCover', playlistId: message.playlistId as string, cover } : null;
		}
		case 'queueList': {
			if (message.pick !== 'all' && message.pick !== 'random') return null;
			if (message.playlistId === undefined) return { type: 'queueList', pick: message.pick };
			return isId(message.playlistId, 64) ? { type: 'queueList', playlistId: message.playlistId as string, pick: message.pick } : null;
		}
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
	/** For Queue one at random; Math.random when left out. */
	random?: () => number;
}

export type LibraryOutcome =
	| { kind: 'error'; reason: RoomErrorReason }
	| { kind: 'changed'; library?: Library; room?: RoomState };

/** Applies one library message. Pure, like the room rules. */
export function applyLibraryMessage(
	library: Library,
	room: RoomState,
	message: LibraryMessage,
	context: LibraryContext
): LibraryOutcome {
	if (!LIBRARY_ALLOWED[context.role].includes(message.type)) return { kind: 'error', reason: 'not-allowed' };
	const who = context.role === 'admin' ? 'Host' : normalizeName(context.sender ?? '');
	switch (message.type) {
		case 'favorite':
			if (!who) return { kind: 'error', reason: 'name-first' };
			return { kind: 'changed', library: setFavorite(library, message.song, who, message.on, context.now) };
		case 'unfavorite':
			return { kind: 'changed', library: removeFavorite(library, message.key) };
		case 'recap': {
			if (!message.on) return { kind: 'changed', library: { ...library, recap: null } };
			const latest = library.nights[0];
			if (!latest) return { kind: 'error', reason: 'nothing-sung' };
			return { kind: 'changed', library: { ...library, recap: latest.id, recapped: latest.id } };
		}
		case 'makePlaylist': {
			if (!who) return { kind: 'error', reason: 'name-first' };
			const id = `playlist-${context.newId()}`;
			let result = makePlaylist(library.playlists, id, message.name, who, context.now);
			if (result.ok && message.song) result = addToPlaylist(result.playlists, id, songKey(message.song), who, context.now);
			return playlistOutcome(message.song ? withSong(library, message.song) : library, result);
		}
		case 'renamePlaylist':
			return playlistOutcome(library, renamePlaylist(library.playlists, message.playlistId, message.name));
		case 'describePlaylist':
			return playlistOutcome(library, describePlaylist(library.playlists, message.playlistId, message.description));
		case 'deletePlaylist':
			return playlistOutcome(library, deletePlaylist(library.playlists, message.playlistId));
		case 'playlistSong': {
			if (!who) return { kind: 'error', reason: 'name-first' };
			const key = songKey(message.song);
			if (message.on) return playlistOutcome(withSong(library, message.song), addToPlaylist(library.playlists, message.playlistId, key, who, context.now));
			return playlistOutcome(library, removeFromPlaylist(library.playlists, message.playlistId, key, { host: context.role === 'admin', name: who }));
		}
		case 'playlistCover':
			return playlistOutcome(library, setPlaylistCover(library.playlists, message.playlistId, message.cover));
		case 'queueList': {
			let keys: string[];
			if (message.playlistId === undefined) keys = [...library.favorites].reverse().map((favorite) => favorite.key);
			else {
				const playlist = library.playlists.find((item) => item.id === message.playlistId);
				if (!playlist) return { kind: 'error', reason: 'playlist-gone' };
				keys = playlist.songs.map((song) => song.key);
			}
			keys = keys.filter((key) => library.songs[key]);
			if (!keys.length) return { kind: 'error', reason: 'no-songs' };
			if (message.pick === 'random') keys = [pickOne(keys, context.random)!];
			let next = room;
			for (const key of keys) {
				// The host adds with no singer yet, as + does elsewhere; singers are picked in the queue.
				const outcome = applyMessage(next, { type: 'enqueue', song: songOf(library.songs[key]), singer: '' }, 'admin', {
					now: context.now,
					newId: context.newId,
					sender: 'Host'
				});
				if (outcome.kind !== 'state') break;
				next = outcome.state;
			}
			if (next === room) return { kind: 'error', reason: 'queue-full' };
			return { kind: 'changed', room: next };
		}
		case 'queueSung': {
			const sung = library.nights
				.flatMap((night) => night.sung)
				.filter((entry) => entry.at >= message.from && entry.at < message.to && library.songs[entry.key])
				// Oldest first, so the songs play back in their original order.
				.sort((x, y) => x.at - y.at);
			if (!sung.length) return { kind: 'error', reason: 'night-gone' };
			let next = room;
			let lastId = '';
			const newId = () => (lastId = context.newId());
			for (const entry of sung) {
				// A song the host added with no singer was sung with none.
				const [singer = '', ...partners] = entry.singers;
				const outcome = applyMessage(next, { type: 'enqueue', song: songOf(library.songs[entry.key]), singer }, 'admin', {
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
			if (next === room) return { kind: 'error', reason: 'queue-full' };
			return { kind: 'changed', room: next };
		}
	}
}

function playlistOutcome(library: Library, result: PlaylistChange): LibraryOutcome {
	if (!result.ok) return { kind: 'error', reason: result.reason };
	return { kind: 'changed', library: prune({ ...library, playlists: result.playlists }) };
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
		recap: typeof input.recap === 'string' ? input.recap : null,
		recapped: typeof input.recapped === 'string' ? input.recapped : null,
		playlists: upgradePlaylists(input.playlists)
	};
}

