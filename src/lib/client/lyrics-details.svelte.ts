// Which song the Lyrics details sheet is open for (LyricsDetailsSheet.svelte), from the "..." menu
// of a queue row, of the song on stage or of any song. One sheet per host page.
import type { Song } from '#lib/core/songs/songs.ts';

class LyricsDetailsOpen {
	song = $state<Song | null>(null);

	open(song: Song) {
		this.song = song;
	}

	close() {
		this.song = null;
	}
}

export const lyricsDetailsOpen = new LyricsDetailsOpen();
