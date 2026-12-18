// The Full song player on song pages (src/lib/core/songs/full-song.ts; mockup
// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-full-song). The room finds each song's
// YouTube video once; this screen keeps the answers for the visit. One song at a time is open, and
// only on this device: YouTube streams it straight here, never to the Soundstage.
import { FULL_SONG_PATH, parseFullSongAnswer } from '#lib/core/songs/full-song.ts';
import type { Song } from '#lib/core/songs/songs.ts';

class FullSongs {
	/** Each song's video by song id: a video id, null for none, or undefined while unknown. */
	videos = $state<Record<string, string | null>>({});
	/** The song whose player is showing, by id. */
	open = $state<string | null>(null);
	/** Where the open player is, in seconds, as YouTube's player tells it; null before it says. */
	time = $state<number | null>(null);
	/** True once the open player says it is paused, ended or cued (full-song.ts playerStopped). */
	stopped = $state(false);
	readonly #asking = new Map<string, Promise<void>>();

	/** The song's video once the room has answered: a video id, or null for none. */
	video(song: Pick<Song, 'id'>): string | null | undefined {
		return this.videos[song.id];
	}

	/** Asks the room for the song's video, once per visit. */
	look(song: Song): Promise<void> {
		if (song.id in this.videos) return Promise.resolve();
		let asking = this.#asking.get(song.id);
		if (!asking) {
			asking = (async () => {
				let video: string | null = null;
				try {
					const response = await fetch(FULL_SONG_PATH, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ song: $state.snapshot(song) })
					});
					if (!response.ok) return;
					video = parseFullSongAnswer(await response.json()).video;
				} catch {
					// The room can't be reached: no button this time, and the next visit asks again.
					return;
				} finally {
					this.#asking.delete(song.id);
				}
				this.videos = { ...this.videos, [song.id]: video };
			})();
			this.#asking.set(song.id, asking);
		}
		return asking;
	}

	/** True while a Full song plays on this device: open, and its player has not said it stopped. */
	get listening(): boolean {
		return this.open !== null && !this.stopped;
	}

	toggle(song: Pick<Song, 'id'>) {
		this.open = this.open === song.id ? null : song.id;
		this.time = null;
		this.stopped = false;
	}

	/** YouTube can't play the song's video here: back to the art, and no button for the rest of the visit. */
	refused(song: Pick<Song, 'id'>) {
		this.videos = { ...this.videos, [song.id]: null };
		this.closeIf(song.id);
	}

	/** Closes the player if this song's is open (its page is going away). */
	closeIf(id: string) {
		if (this.open === id) this.close();
	}

	close() {
		this.open = null;
		this.time = null;
		this.stopped = false;
	}
}

export const fullSongs = new FullSongs();
