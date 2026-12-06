/**
 * The host's Liked songs, History and recap as the room sees them (src/lib/core/songs/library.ts),
 * and the cheers sent during each song. The library belongs to the host, not the room: it lives in
 * the host's own object (src/host.ts) and is read once per wake. Cheers belong to the room.
 *
 * Album art for saved songs is looked up again from the catalogue when shown and kept in memory
 * only, so no Deezer art addresses are stored (Deezer's developer terms, 27 Oct 2026).
 */
import { linkedVideo, videoPicture } from '../../src/lib/core/songs/youtube-link.ts';
import type { ServerMessage } from '../../src/lib/core/room/protocol.ts';
import { libraryView, type Library } from '../../src/lib/core/songs/library.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { catalog } from './catalog.ts';

/** What the host's object offers for the library. */
export interface LibraryShelf {
	library(): Promise<unknown>;
	saveLibrary(next: Library): Promise<void>;
}

export interface LibraryOptions {
	storage: Pick<DurableObjectStorage, 'get' | 'put'>;
	host: () => Promise<LibraryShelf>;
	/** Whether a song is ready to sing in this room. */
	prepared: (song: Song) => boolean;
	broadcast: (message: ServerMessage) => void;
	/** The recap showed: the session is over (guest photos are deleted). */
	onRecap: () => Promise<void>;
	waitUntil: (work: Promise<unknown>) => void;
}

export class RoomLibrary {
	/** The host's library, read from the host's object once per wake. */
	#library: Library | null = null;
	/** Cheers sent during each song on stage, by queue entry id, for history and the party tally. */
	#cheers: Record<string, number> | null = null;
	readonly #art = new Map<string, string | null>();

	constructor(private readonly o: LibraryOptions) {}

	/** The library if this wake has read it. */
	get now(): Library | null {
		return this.#library;
	}

	async load(): Promise<Library> {
		// RPC results lose readonly tuples in their type; the value is the Library the host keeps.
		this.#library ??= (await (await this.o.host()).library()) as unknown as Library;
		return this.#library;
	}

	/** Keeps a changed library in the host's object and sends it to every screen. */
	async change(next: Library): Promise<void> {
		if (next === this.#library) return;
		if (next.recap && next.recap !== this.#library?.recap) await this.o.onRecap();
		this.#library = next;
		await (await this.o.host()).saveLibrary(next);
		this.o.broadcast(this.message(next));
	}

	async cheers(): Promise<Record<string, number>> {
		this.#cheers ??= (await this.o.storage.get<Record<string, number>>('cheers')) ?? {};
		return this.#cheers;
	}

	async saveCheers(cheers: Record<string, number>): Promise<void> {
		this.#cheers = cheers;
		await this.o.storage.put('cheers', cheers);
	}

	/** Forgets what this wake read (a new room starts, or the room ends). */
	forget(): void {
		this.#library = null;
		this.#cheers = null;
	}

	/** The library for the screens, with album art where it is known. Unknown art is looked up, and screens hear again once it is. */
	message(library: Library): ServerMessage {
		const view = libraryView(library, this.o.prepared);
		const missing: Song[] = [];
		const withArt = (song: Song): Song => {
			const art = this.#art.get(song.id);
			if (art) return { ...song, art };
			if (art === undefined) missing.push(song);
			return song;
		};
		for (const favorite of view.favorites) favorite.song = withArt(favorite.song);
		for (const night of view.nights) for (const sung of night.sung) sung.song = withArt(sung.song);
		if (missing.length) this.o.waitUntil(this.#lookUpArt(missing));
		return { type: 'library', library: view };
	}

	async #lookUpArt(songs: Song[]): Promise<void> {
		for (const song of songs) this.#art.set(song.id, null);
		let found = false;
		for (const song of songs) {
			try {
				// A song added from a YouTube link no catalogue knows shows a picture from its video.
				const video = linkedVideo(song);
				const art = (await catalog.get(song.id))?.art ?? (video && !song.isrc ? videoPicture(video) : null);
				this.#art.set(song.id, art);
				found ||= !!art;
			} catch {
				this.#art.delete(song.id);
			}
		}
		if (found && this.#library) this.o.broadcast(this.message(this.#library));
	}
}
