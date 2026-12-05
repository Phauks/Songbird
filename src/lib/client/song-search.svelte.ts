/**
 * The song search shared by guest devices and the host's top search (/api/search, Deezer first),
 * with artists, albums and playlists for the same words (browse.svelte.ts). It searches a moment after
 * typing stops and after any input method has finished (docs/languages.md).
 */
import type { Song } from '#lib/core/songs/songs.ts';
import type { BrowseResults } from '#lib/core/songs/browse.ts';
import { findBrowse } from '#lib/client/browse.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

export type SearchShow = 'all' | 'songs' | 'artists' | 'albums' | 'playlists';

/**
 * The All, Songs, Artists, Albums and Playlists chips over the results (Add menu and browsing
 * mockup, 2026-12-04; playlists: Trevor, 2026-12-05).
 */
export const SEARCH_SHOWS: { show: SearchShow; label: () => string }[] = [
	{ show: 'all', label: m.browse_all },
	{ show: 'songs', label: m.browse_songs },
	{ show: 'artists', label: m.browse_artists },
	{ show: 'albums', label: m.browse_albums },
	{ show: 'playlists', label: m.browse_playlists }
];

/** Wait after the last key before searching, in ms (our own pick). */
const SETTLE_MS = 300;

export interface SongSearchOptions {
	/** Called when results come for words other than the ones shown, so the list can go back to its top. */
	onNewWords?: () => void;
}

export class SongSearch {
	results = $state.raw<Song[]>([]);
	found = $state.raw<BrowseResults>({ artists: [], albums: [], playlists: [] });
	searching = $state(false);
	/** `down`: the search answered with an error; `failed`: no answer at all. */
	problem = $state<'down' | 'failed' | null>(null);
	#tries = $state(0);
	/** The words whose results are showing, so a new search starts at the top of the list (Trevor, 2026-12-04). */
	#shown = '';

	/**
	 * Call while a component starts: it follows `words` until that component goes away. `words`
	 * gives the settled text of the box, or null while nothing may be searched yet.
	 */
	constructor(words: () => string | null, options: SongSearchOptions) {
		const current = () => words()?.trim() ?? null;

		$effect(() => {
			const text = current();
			void this.#tries;
			if (text === null) return;
			// An empty box shows nothing: charts are in Discover (Trevor, 2026-12-05: "we shouldn't show
			// popular songs as soon as opening search").
			if (!text) {
				this.results = [];
				this.searching = false;
				this.problem = null;
				this.#shown = '';
				return;
			}
			this.searching = true;
			const timer = setTimeout(
				async () => {
					try {
						const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`);
						const body = (await response.json()) as { songs: Song[] };
						if (text !== current()) return;
						this.results = body.songs;
						if (text !== this.#shown) options.onNewWords?.();
						this.#shown = text;
						this.problem = response.ok ? null : 'down';
					} catch {
						if (text === current()) this.problem = 'failed';
					} finally {
						if (text === current()) this.searching = false;
					}
				},
				SETTLE_MS
			);
			return () => clearTimeout(timer);
		});

		// Artists, albums and playlists for the same words.
		$effect(() => {
			const text = current();
			this.found = { artists: [], albums: [], playlists: [] };
			if (!text) return;
			const timer = setTimeout(async () => {
				const answer = await findBrowse(text);
				if (answer && text === current()) this.found = answer;
			}, SETTLE_MS);
			return () => clearTimeout(timer);
		});
	}

	/** Searches the same words again ("Try again"). */
	retry(): void {
		this.#tries++;
	}
}
