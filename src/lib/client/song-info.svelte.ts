// Each queued song's album and first release year, asked from the relay once a song and kept
// while the page is open (src/lib/core/songs/song-info.ts; Trevor 2026-12-10: the queue row
// "also said the album and what year it came out"). Songs are asked one after another, never all
// at once: the relay asks MusicBrainz at most once a second (relay/src/song-info.ts), and a
// queue of twenty asked together would have the last ones give up waiting. A song whose year
// did not come is asked about again later (shouldAskSongInfo).
import { SvelteMap } from 'svelte/reactivity';
import { songKey } from '#lib/core/songs/library.ts';
import { parseSongInfo, shouldAskSongInfo, songInfoAddress, type SongInfo } from '#lib/core/songs/song-info.ts';
import type { Song } from '#lib/core/songs/songs.ts';

class SongInfoStore {
	#known = new SvelteMap<string, SongInfo>();
	#asked = new Map<string, { tries: number; at: number; full: boolean }>();
	#line: Promise<void> = Promise.resolve();

	/** What is known about the song so far; undefined until the relay has answered. */
	of(song: Pick<Song, 'id' | 'isrc'>): SongInfo | undefined {
		return this.#known.get(songKey(song));
	}

	/** Asks about these songs: each once, and again later while its album or year is missing. */
	want(songs: readonly Pick<Song, 'id' | 'isrc'>[]): void {
		for (const song of songs) {
			const key = songKey(song);
			const address = songInfoAddress(song);
			const last = this.#asked.get(key);
			if (!address || !shouldAskSongInfo(last, Date.now())) continue;
			this.#asked.set(key, { tries: (last?.tries ?? 0) + 1, at: Date.now(), full: false });
			this.#line = this.#line.then(() => this.#ask(key, address));
		}
	}

	async #ask(key: string, address: string): Promise<void> {
		try {
			const response = await fetch(address);
			if (!response.ok) return;
			const info = parseSongInfo(await response.json());
			// A later answer never takes away what an earlier one gave.
			const known = { ...this.#known.get(key), ...info };
			this.#known.set(key, known);
			const asked = this.#asked.get(key);
			if (asked) asked.full = known.album !== undefined && known.year !== undefined;
		} catch {
			// Offline or the relay is busy: the row shows the artist alone.
		}
	}
}

export const songInfo = new SongInfoStore();
