/**
 * The timed lyrics of the song on stage, for the host's player (HostLyrics.svelte). Asked for
 * again while the song is being prepared, since the rented GPU makes the lyrics after the stems.
 * Demo songs have made-up lyrics (demo-stage.ts), as on the Soundstage.
 */
import type { TimedLyrics } from '#lib/core/ports.ts';
import { demoLyrics, isDemoSong } from '#lib/core/stage/demo-stage.ts';
import type { Song } from '#lib/core/songs/songs.ts';

export class LyricsFetch {
	lyrics = $state<TimedLyrics | null>(null);
	#for = '';
	#asked = '';

	/** Follows `song`; `step` is its prep step, so the lyrics are asked for again as prep moves on. */
	follow(song: Song | null | undefined, step: string): void {
		if (!song) {
			this.#for = this.#asked = '';
			this.lyrics = null;
			return;
		}
		if (song.id !== this.#for) {
			this.#for = song.id;
			this.lyrics = isDemoSong(song.id) ? demoLyrics(song.id, song.duration) : null;
		}
		const asked = `${song.id}:${step}`;
		if (this.lyrics || asked === this.#asked) return;
		this.#asked = asked;
		const id = song.id;
		fetch(`/api/songs/${encodeURIComponent(id)}/lyrics`)
			.then((response) => (response.ok ? response.json() : null))
			.then((found: TimedLyrics | null) => {
				if (this.#for === id && found && Array.isArray(found.lines)) this.lyrics = found;
			})
			.catch(() => {});
	}
}
