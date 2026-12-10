/**
 * The mixer's part meters (core/sound/meters.ts): fetches the song on stage's envelopes.json
 * from the room and reads it at the song's playing time on every animation frame while the
 * page is shown, so nothing extra goes through the relay. No meters while the song has none.
 */
import type { RoomConnection } from '#lib/client/room.svelte.ts';
import { meterLevels } from '#lib/core/sound/meters.ts';
import type { SongLevel } from '#lib/core/sound/mixer.ts';
import { songSecondsAt } from '#lib/core/room/queue.ts';
import { songPlaying } from '#lib/core/updates/reload.ts';
import { parseRawEnvelopes, type RawEnvelopes } from '#lib/core/stage/look.ts';
import { isDemoSong } from '#lib/core/stage/demo-stage.ts';
import { playedMix } from '#lib/core/party/locks.ts';

export class PartMeters {
	/** Each part's meter, 0 to 100; a part without one is left out. */
	levels = $state<Partial<Record<SongLevel, number>>>({});
	/** The song on stage's envelopes.json once fetched; the output wave reads it too (OutputWave.svelte). */
	envelopes: RawEnvelopes | null = null;
	#song: string | null = null;
	/** The song whose file was asked for, so it is asked for once. */
	#asked: string | null = null;

	constructor(room: () => RoomConnection | null) {
		$effect(() => {
			const connection = room();
			const state = connection?.state;
			const id = state?.nowPlaying?.song.id ?? null;
			// The file is there once the song can play; the sample songs have theirs from the start.
			const ready = id ? isDemoSong(id) || (connection?.prep[id]?.playable ?? false) : false;
			if (id !== this.#song) {
				this.#song = id;
				this.envelopes = null;
				this.#asked = null;
				this.levels = {};
			}
			if (id && ready && this.#asked !== id) {
				this.#asked = id;
				void this.#fetch(id);
			}
		});
		$effect(() => {
			let frame = 0;
			const tick = () => {
				const connection = room();
				const state = connection?.state;
				if (state && this.envelopes && document.visibilityState === 'visible') {
					const next = meterLevels(this.envelopes, songSecondsAt(state, connection.serverNow() - state.stageDelay * 1000), playedMix(state), songPlaying(state));
					if (!same(next, this.levels)) this.levels = next;
				}
				frame = requestAnimationFrame(tick);
			};
			frame = requestAnimationFrame(tick);
			return () => cancelAnimationFrame(frame);
		});
	}

	async #fetch(id: string): Promise<void> {
		try {
			const response = await fetch(`/api/songs/${id}/envelopes`);
			if (!response.ok) return;
			const envelopes = parseRawEnvelopes(await response.json());
			if (this.#song === id) this.envelopes = envelopes;
		} catch {
			// No meters for this song; the faders still work.
		}
	}
}

function same(a: Partial<Record<SongLevel, number>>, b: Partial<Record<SongLevel, number>>): boolean {
	const keys = Object.keys(a) as SongLevel[];
	return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
