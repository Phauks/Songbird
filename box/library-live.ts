/**
 * Favorites, song history and the night's recap while the server runs: the rules are in
 * src/lib/core/songs/library.ts, the file is box/library-store.ts (LibraryStore port). This keeps the
 * library in memory, adds album art for the screens and sends changes out.
 */
import {
	applyLibraryMessage,
	libraryView,
	recordChange,
	songsToPrepare as favoritesToPrepare,
	updateRecap,
	type Library,
	type LibraryMessage
} from '../src/lib/core/songs/library.ts';
import { finalScore } from '../src/lib/core/singing/live-score.ts';
import type { Peer } from '../src/lib/core/room/hub.ts';
import type { CatalogProvider, LibraryStore } from '../src/lib/core/ports.ts';
import type { ServerMessage } from '../src/lib/core/room/protocol.ts';
import type { RoomState } from '../src/lib/core/room/queue.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { errorText } from './config.ts';
import type { LiveRoom } from './live-room.ts';
import type { GuestPhotos } from './photos.ts';
import type { SongPrep } from './prep.ts';

export interface LiveLibraryOptions {
	store: LibraryStore;
	catalog: CatalogProvider;
	prep: SongPrep;
	photos: GuestPhotos;
	/** Song files go if the host keeps them only for the night (src/lib/core/prep/storage.ts). */
	nightOver?: () => void;
	/** Whether getting the next favorite ready fits under the size limit. */
	roomForAhead?: (wanted: Song[]) => boolean;
	/** More songs to get ready after favorites: suggestions for voices not known yet (relay/src/suggestions.ts). */
	alsoAhead?: () => Song[];
	/** Runs after every change to favorites and history (suggestions follow them). */
	changed?: () => void;
}

export class LiveLibrary {
	/**
	 * Album art for saved songs, looked up again from the catalogue when shown and kept in memory
	 * only, so no Deezer art addresses are written to disk (Deezer's developer terms, 27 Oct 2026).
	 */
	private readonly artCache = new Map<string, string | null>();
	private artLookups: Promise<void> = Promise.resolve();
	/** Cheers sent during each song on stage, by queue entry id, for history and the night's recap. */
	private readonly cheersBySong = new Map<string, number>();
	/** Which favorites were ready when the screens last heard, so "Ready" updates as songs finish. */
	private readyFavorites = '';
	private timer: ReturnType<typeof setTimeout> | undefined;

	private constructor(
		private readonly live: LiveRoom,
		private readonly options: LiveLibraryOptions,
		public library: Library
	) {}

	static async open(live: LiveRoom, options: LiveLibraryOptions): Promise<LiveLibrary> {
		return new LiveLibrary(live, options, await options.store.load());
	}

	private isPrepared = (song: Song): boolean => this.options.prep.isPrepared(song.id);

	message(): ServerMessage {
		const view = libraryView(this.library, this.isPrepared);
		for (const favorite of view.favorites) favorite.song = this.withArt(favorite.song);
		for (const night of view.nights) for (const sung of night.sung) sung.song = this.withArt(sung.song);
		return { type: 'library', library: view };
	}

	/** After favorites become ready, the screens hear once. */
	announceIfFavoritesReady() {
		const { library } = this;
		const ready = library.favorites
			.filter((favorite) => library.songs[favorite.key] && this.options.prep.isPrepared(library.songs[favorite.key].catalogId))
			.map((favorite) => favorite.key)
			.join(',');
		if (ready === this.readyFavorites) return;
		this.readyFavorites = ready;
		this.announceSoon();
	}

	change(next: Library) {
		if (next === this.library) return;
		// The recap means the night is over: guest photos are deleted (src/lib/core/stage/photos.ts), and
		// song files go if the host keeps them only for the night (src/lib/core/prep/storage.ts).
		const nightOver = !!next.recap && next.recap !== this.library.recap;
		if (nightOver) this.options.photos.clear();
		this.library = next;
		if (nightOver) this.options.nightOver?.();
		this.options.store.save(next).catch((error) => {
			const detail = errorText(error);
			this.live.report(/ENOSPC|space/i.test(detail) ? 'disk-full' : 'unknown', 'library', {
				detail: `Saving favorites and history failed: ${detail}`
			});
		});
		this.live.publish(this.message());
		this.prepareFavoritesAhead();
		this.options.changed?.();
	}

	/**
	 * "Get favorites ready ahead of time": hands favorites that are not prepared yet to song
	 * preparation as background work, which runs only while nothing queued for tonight is waiting.
	 * With the switch off the list is empty, which also stops any background work.
	 */
	prepareFavoritesAhead() {
		const wanted = this.songsAhead();
		// Under a size limit, only while the next song fits, so getting songs ready never pushes
		// other favorites out in a loop (src/lib/core/prep/storage.ts roomForAhead).
		if (wanted.length && this.options.roomForAhead && !this.options.roomForAhead(wanted)) return this.options.prep.prepareInBackground([]);
		this.options.prep.prepareInBackground(wanted);
	}

	/** Favorites not prepared yet, then other songs worth getting ready (`alsoAhead`). */
	songsAhead(): Song[] {
		const favorites = favoritesToPrepare(this.library, this.isPrepared);
		const seen = new Set(favorites.map((song) => song.id));
		return [...favorites, ...(this.options.alsoAhead?.() ?? []).filter((song) => !seen.has(song.id))];
	}

	/** A favorite or history message from a screen. */
	handle(ws: { send(text: string): unknown }, message: LibraryMessage, peer: Peer) {
		const outcome = applyLibraryMessage(this.library, this.live.room, message, {
			now: Date.now(),
			newId: () => crypto.randomUUID(),
			role: peer.role,
			sender: peer.name
		});
		if (outcome.kind === 'error') {
			ws.send(JSON.stringify({ type: 'error', reason: outcome.reason } satisfies ServerMessage));
			return;
		}
		if (outcome.room) this.live.set(outcome.room);
		if (outcome.library) this.change(outcome.library);
	}

	/** Records the room's change in history (with cheers and score) and updates the recap. */
	recordRoomChange(before: RoomState, after: RoomState, now: number) {
		const recorded = recordChange(this.library, before, after, now, (entry) => ({
			cheers: this.cheersBySong.get(entry.id),
			score: finalScore(after.scores, entry.id)
		}));
		this.change(updateRecap(recorded, after, now));
		for (const id of this.cheersBySong.keys()) if (id !== after.nowPlaying?.id) this.cheersBySong.delete(id);
	}

	/** Cheers so far for a queue entry (the party tally takes them when the song ends). */
	cheersFor(entryId: string): number {
		return this.cheersBySong.get(entryId) ?? 0;
	}

	/** A cheer for the entry on stage. */
	cheer(entryId: string) {
		this.cheersBySong.set(entryId, (this.cheersBySong.get(entryId) ?? 0) + 1);
	}

	/** The recap shows by itself after a quiet hour (library.ts updateRecap). */
	tick(now: number) {
		this.change(updateRecap(this.library, this.live.room, now));
	}

	private withArt(song: Song): Song {
		const art = this.artCache.get(song.id);
		if (art) return { ...song, art };
		if (art === undefined) {
			this.artCache.set(song.id, null);
			this.artLookups = this.artLookups.then(async () => {
				try {
					const found = (await this.options.catalog.get(song.id))?.art ?? null;
					this.artCache.set(song.id, found);
					if (found) this.announceSoon();
				} catch {
					this.artCache.delete(song.id);
				}
			});
		}
		return song;
	}

	/** Art arrives one song at a time; screens get one update for a batch of them. */
	private announceSoon() {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.live.publish(this.message()), 300);
	}
}
