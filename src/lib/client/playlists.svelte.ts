// Which song the Save to playlist sheet is open for (SavePlaylistSheet.svelte), from any song's
// "..." menu. One sheet per page, so any menu can open it.
import type { Song } from '#lib/core/songs/songs.ts';

class PlaylistSave {
	song = $state<Song | null>(null);

	open(song: Song) {
		this.song = song;
	}

	close() {
		this.song = null;
	}
}

export const playlistSave = new PlaylistSave();
