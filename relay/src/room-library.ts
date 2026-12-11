/**
 * The host's Liked songs, History and recap as the room sees them (src/lib/core/songs/library.ts),
 * and the cheers sent during each song. The library belongs to the host, not the room: it lives in
 * the host's own object (src/host.ts) and is read once per wake. Cheers belong to the room.
 *
 * Each kind of screen gets its own part (libraryViewFor: a guest device never gets the host's Liked
 * songs, the Soundstage only the recap), whole when it joins and then only the parts that change
 * (libraryUpdate), so a like does not send History to every device again.
 *
 * Album art for saved songs is looked up again from the catalogue when shown and kept in memory
 * only, so no Deezer art addresses are stored (Deezer's developer terms, 27 Oct 2026).
 */
import { linkedVideo, videoPicture } from '../../src/lib/core/songs/youtube-link.ts';
import type { Role, ServerMessage } from '../../src/lib/core/room/protocol.ts';
import { libraryUpdate, libraryUpdateFor, libraryView, libraryViewFor, type Library, type LibraryView } from '../../src/lib/core/songs/library.ts';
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
	/** Sends each screen its own message by its role (null: nothing for that role). */
	sendByRole: (messageFor: (role: Role) => ServerMessage | null) => void;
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
	/** The library as the screens last heard it, so a change sends only what differs. Lost when the room sleeps. */
	#sent: LibraryView | null = null;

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

	/** Keeps a changed library in the host's object and tells every screen what changed. */
	async change(next: Library): Promise<void> {
		if (next === this.#library) return;
		if (next.recap && next.recap !== this.#library?.recap) await this.o.onRecap();
		this.#library = next;
		await (await this.o.host()).saveLibrary(next);
		this.#tell(next);
	}

	/** Sends screens what changed since they last heard, or their whole part when this wake has not sent any yet. */
	#tell(library: Library): void {
		const view = this.#view(library);
		const before = this.#sent;
		this.#sent = view;
		if (!before) return this.o.sendByRole((role) => ({ type: 'library', library: libraryViewFor(view, role) }));
		const update = libraryUpdate(before, view);
		if (!update) return;
		this.o.sendByRole((role) => {
			const mine = libraryUpdateFor(update, role);
			return mine && { type: 'libraryUpdate', update: mine };
		});
	}

	async cheers(): Promise<Record<string, number>> {
		this.#cheers ??= (await this.o.storage.get<Record<string, number>>('cheers')) ?? {};
		return this.#cheers;
	}

	async saveCheers(cheers: Record<string, number>): Promise<void> {
		this.#cheers = cheers;
		await this.o.storage.put('cheers', cheers);
	}

	/** Reads the library again from the host's object and sends every screen its part (the host signed in to an account). */
	async reload(): Promise<void> {
		this.forget();
		this.#tell(await this.load());
	}

	/** Forgets what this wake read (a new room starts, or the room ends). */
	forget(): void {
		this.#library = null;
		this.#sent = null;
		this.#cheers = null;
	}

	/** The whole of one screen's part of the library, for a screen that joins. */
	message(library: Library, role: Role): ServerMessage {
		const view = this.#view(library);
		this.#sent ??= view;
		return { type: 'library', library: libraryViewFor(view, role) };
	}

	/** The library with album art where it is known. Unknown art is looked up, and screens hear again once it is. */
	#view(library: Library): LibraryView {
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
		return view;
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
		if (found && this.#library) this.#tell(this.#library);
	}
}
