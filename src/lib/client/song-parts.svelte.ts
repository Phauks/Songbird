/**
 * A song's lines and saved parts from the room (relay/src/song-data.ts), for duets and groups:
 * the stage tags lines with who sings them, the admin parts editor edits them, and phones show
 * each singer their own lines. Asked again when the host saves parts (RoomState.partsRev).
 */
import { parseSongParts, type PartLine, type SongParts } from '#lib/core/lyrics/parts.ts';

export class SongPartsFetch {
	lines = $state<PartLine[]>([]);
	saved = $state<SongParts | null>(null);
	/** Whether the answer for the current song has arrived. */
	loaded = $state(false);
	#for = '';
	#asked = '';

	/**
	 * Asks for `songId`'s parts once per saved change; null clears them. Songs not prepared yet are
	 * asked again a few times, and again each time their prep `step` moves on, as a first song can
	 * wait minutes for its machine.
	 */
	follow(songId: string | null | undefined, rev: number, step?: string): void {
		const key = songId ? `${songId}@${rev}` : '';
		const asked = `${key}:${step ?? ''}`;
		if (key === this.#for && (this.lines.length > 0 || asked === this.#asked)) return;
		this.#asked = asked;
		const sameSong = !!songId && this.#for.startsWith(`${songId}@`);
		this.#for = key;
		if (!sameSong) {
			this.lines = [];
			this.saved = null;
			this.loaded = false;
		}
		if (!songId) return;
		const load = (attempt: number) =>
			fetch(`/api/songs/${encodeURIComponent(songId)}/parts`)
				.then((response) => (response.ok ? response.json() : null))
				.then((value: { lines?: unknown; saved?: unknown } | null) => {
					if (this.#asked !== asked) return;
					const lines = Array.isArray(value?.lines) ? (value.lines as PartLine[]) : [];
					this.lines = lines;
					this.saved = value?.saved ? parseSongParts(value.saved) : null;
					this.loaded = true;
					// Lyrics arrive once song prep has timed them.
					if (!lines.length && attempt < 10) setTimeout(() => this.#asked === asked && load(attempt + 1), 15_000);
				})
				.catch(() => {
					if (this.#asked === asked && attempt < 10) setTimeout(() => load(attempt + 1), 15_000);
				});
		void load(0);
	}
}
