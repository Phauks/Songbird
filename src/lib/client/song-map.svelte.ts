/**
 * The song map of the song on stage (trim.ts): sung lines, beats and bars from the room,
 * for the break display and the skip buttons.
 */
import { parseSongMap, type SongMap } from '#lib/core/playback/trim.ts';

/** How often a map not made yet is asked for again, and how many times, between moves of song prep. */
const RETRY_MS = 15_000;
const RETRIES = 10;

export class SongMapFetch {
	map = $state<SongMap | null>(null);
	#for = '';
	#asked = '';

	/**
	 * Asks for the map of `songId`; null clears it. A song not prepared yet is asked again a few
	 * times, and again each time its prep `step` moves on, as a first song can wait minutes for its
	 * machine. `recording` is the upload it is made from: Change recording makes a new map.
	 */
	follow(songId: string | null | undefined, step?: string, recording = ''): void {
		if (!songId) {
			this.#for = this.#asked = '';
			this.map = null;
			return;
		}
		const which = `${songId}\u0000${recording}`;
		if (which !== this.#for) {
			this.#for = which;
			this.map = null;
		}
		const asked = `${which}:${step ?? ''}`;
		if (this.map !== null || asked === this.#asked) return;
		this.#asked = asked;
		const load = (attempt: number) =>
			fetch(`/api/songs/${encodeURIComponent(songId)}/songmap`)
				.then((response) => (response.ok ? response.json() : null))
				.then((value) => {
					if (this.#asked !== asked) return;
					const map = value ? parseSongMap(value) : null;
					if (map) this.map = map;
					else if (attempt < RETRIES) setTimeout(() => this.#asked === asked && load(attempt + 1), RETRY_MS);
				})
				.catch(() => {
					if (this.#asked === asked && attempt < RETRIES) setTimeout(() => load(attempt + 1), RETRY_MS);
				});
		void load(0);
	}
}
