// The song preview player (src/lib/core/songs/preview.ts; approved previews mockup
// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy). One player for the whole screen, so only
// one preview plays at a time: starting another stops the first. It plays only on this device,
// never on the Soundstage.
import { previewAddress, PREVIEW_SECONDS } from '#lib/core/songs/preview.ts';
import type { Song } from '#lib/core/songs/songs.ts';

/** How long after an add its row may leave the list without stopping the preview (our own pick). */
const ADDED_GRACE_MS = 5000;

class PreviewPlayer {
	/** The song whose preview is playing or starting, by id. */
	playing = $state<string | null>(null);
	/** True until the first sound comes out. */
	loading = $state(false);
	/** Seconds played. */
	time = $state(0);
	/** How long the clip is, once known. */
	length = $state(PREVIEW_SECONDS);
	/** Songs whose preview could not play this visit, by id: their art loses its play button. */
	missing = $state<string[]>([]);
	#audio: HTMLAudioElement | null = null;
	/** The song just added to the queue while its preview played, and until when its row may leave. */
	#added: { id: string; until: number } | null = null;

	/** True when this song's art should offer a preview. */
	offers(song: Pick<Song, 'id' | 'isrc'>): boolean {
		return previewAddress(song) !== null && !this.missing.includes(song.id);
	}

	toggle(song: Pick<Song, 'id' | 'isrc'>) {
		if (this.playing === song.id) this.stop();
		else this.play(song);
	}

	play(song: Pick<Song, 'id' | 'isrc'>) {
		const address = previewAddress(song);
		if (!address) return;
		const audio = this.#player();
		this.#added = null;
		this.playing = song.id;
		this.loading = true;
		this.time = 0;
		this.length = PREVIEW_SECONDS;
		audio.src = address;
		audio.play().catch(() => {
			// Stopped before it started (another tap), or the browser refused: the error event says which.
			if (this.playing === song.id && audio.error) this.#failed(song.id);
		});
	}

	/** Stops whatever is playing. Safe to call when nothing is. */
	stop() {
		this.#added = null;
		this.playing = null;
		this.loading = false;
		this.time = 0;
		if (this.#audio) {
			this.#audio.pause();
			this.#audio.removeAttribute('src');
			this.#audio.load();
		}
	}

	/**
	 * Stops only if this song is the one playing (its row is going away). A row that leaves because
	 * its song was just added (a list of suggestions drops a song once it is in the queue) does not
	 * stop it.
	 */
	stopIf(id: string) {
		if (this.playing !== id) return;
		if (this.#added?.id === id && Date.now() < this.#added.until) return;
		this.stop();
	}

	/**
	 * A song was added to the queue: its preview plays on (Trevor, 2026-12-09: adding a song to the
	 * queue must not stop its preview), also when the add takes its row off the list. The
	 * list's new answer comes within a second or two (the room waits half a second to send it), so
	 * a row that leaves later than `ADDED_GRACE_MS` left for another reason.
	 */
	added(id: string) {
		if (this.playing === id) this.#added = { id, until: Date.now() + ADDED_GRACE_MS };
	}

	#failed(id: string) {
		if (!this.missing.includes(id)) this.missing = [...this.missing, id];
		this.stop();
	}

	#player(): HTMLAudioElement {
		if (this.#audio) return this.#audio;
		const audio = new Audio();
		audio.preload = 'auto';
		audio.addEventListener('playing', () => (this.loading = false));
		audio.addEventListener('timeupdate', () => (this.time = audio.currentTime));
		audio.addEventListener('durationchange', () => {
			if (Number.isFinite(audio.duration) && audio.duration > 0) this.length = audio.duration;
		});
		audio.addEventListener('ended', () => this.stop());
		audio.addEventListener('error', () => {
			// An error after stop() (src removed) is not a failed preview.
			if (this.playing && audio.getAttribute('src')) this.#failed(this.playing);
		});
		this.#audio = audio;
		return audio;
	}
}

export const preview = new PreviewPlayer();
