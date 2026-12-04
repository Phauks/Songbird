/**
 * When an open page takes a new build of Songbird after a deploy (Trevor, 2026-12-04: "need better
 * update pushing when in app, I have to manually clear cookies to be sure change go in").
 *
 * The page reloads by itself, so nobody clears site data by hand, but never in the middle of a
 * song: a reload stops the Soundstage's music and a guest device's mic. The room keeps the queue and
 * the song's place on the server, so a reload between songs loses nothing. A page in view also
 * waits until nobody has touched it for a while, so it does not reload under someone's finger
 * (our own rule).
 */

import type { RoomState } from '../room/queue.ts';

/** How long a page in view must sit untouched before it reloads, in ms (our own choice). */
export const RELOAD_IDLE_MS = 20_000;

export interface ReloadSituation {
	/** A newer build is on the server (SvelteKit's `updated`). */
	updated: boolean;
	/** A song is playing in the room. */
	playing: boolean;
	/** The page is out of view: a background tab, a closed laptop lid, a locked phone. */
	hidden: boolean;
	/** Ms since the person last touched, clicked or typed on this page. */
	idleMs: number;
}

/** A song is playing, not paused, in the room. */
export function songPlaying(state: Pick<RoomState, 'nowPlaying' | 'playback'> | null | undefined): boolean {
	return !!state?.nowPlaying && !!state.playback && state.playback.pausedAt === null;
}

export function reloadForUpdate(situation: ReloadSituation): boolean {
	if (!situation.updated || situation.playing) return false;
	return situation.hidden || situation.idleMs >= RELOAD_IDLE_MS;
}
