/**
 * The song map of the song on stage (trim.ts): sung lines, beats and bars from the room server,
 * for the break display, the count-in and the skip buttons.
 */
import { parseSongMap, type SongMap } from '#lib/core/playback/trim.ts';

export class SongMapFetch {
	map = $state<SongMap | null>(null);
	#for = '';

	/** Asks for the map of `songId` once; null clears it. A song not prepared yet is asked again later. */
	follow(songId: string | null | undefined): void {
		if (!songId) {
			this.#for = '';
			this.map = null;
			return;
		}
		if (songId === this.#for) return;
		this.#for = songId;
		this.map = null;
		const load = (attempt: number) =>
			fetch(`/api/songs/${encodeURIComponent(songId)}/songmap`)
				.then((response) => (response.ok ? response.json() : null))
				.then((value) => {
					if (this.#for !== songId) return;
					const map = value ? parseSongMap(value) : null;
					if (map) this.map = map;
					else if (attempt < 10) setTimeout(() => this.#for === songId && load(attempt + 1), 15_000);
				})
				.catch(() => {
					if (this.#for === songId && attempt < 10) setTimeout(() => load(attempt + 1), 15_000);
				});
		void load(0);
	}
}
