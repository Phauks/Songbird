// Which song the Change recording sheet is open for (RecordingSheet.svelte), from the "..." menu
// of a queue row or of the song on stage. One sheet per host page, so either menu can open it.
import type { Song } from '#lib/core/songs/songs.ts';

class RecordingChange {
	song = $state<Song | null>(null);

	open(song: Song) {
		this.song = song;
	}

	close() {
		this.song = null;
	}
}

export const recordingChange = new RecordingChange();
