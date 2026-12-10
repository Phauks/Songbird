/**
 * The fairness locks (Games): while a song is a contest, the host's "Same speed in contests" keeps
 * the tempo at 1.00x and "No guide vocals in contests" keeps the lead vocals silent, so nobody is
 * ranked on a slowed song or with the original singer in their mic.
 *
 * The locks change what plays, never the host's own mix (RoomState.mix): the Lead level and the
 * tempo the host set stay in the room and are heard again when the contest ends or a lock is
 * switched off. Before 2026-12-10 the locks overwrote the mix, so with Games on the Lead fader and
 * the tempo sprang back and the host's levels were lost for the rest of the room (Trevor,
 * 2026-12-09: "mixer settings are hard to change with Games on"). Pure TypeScript.
 */
import type { MixSettings, RoomState } from '../room/queue.ts';
import { allowedRate } from '../playback/key-tempo.ts';
import { kingOn, ranked, teamsOn } from './settings.ts';

type Contested = Pick<RoomState, 'party' | 'nowPlaying'>;

/**
 * Whether the song now is a contest, so the fairness locks apply: songs are ranked, teams or
 * King of the stage are playing, or a battle is on stage.
 */
export function contest(state: Contested): boolean {
	return ranked(state.party) || teamsOn(state.party) || kingOn(state.party) || (state.party.on && !!state.nowPlaying?.battle);
}

/** Which of the mixer's controls Games holds now. */
export interface MixLocks {
	/** The lead vocals play at 0, whatever the Lead fader says. */
	vocals: boolean;
	/** The song plays at 1.00x, whatever the tempo says. */
	tempo: boolean;
}

export function mixLocks(state: Contested): MixLocks {
	const locked = contest(state);
	return { vocals: locked && state.party.noGuide, tempo: locked && state.party.sameSpeed };
}

/** The mix as it plays: the host's own, with what Games holds (lead vocals 0, tempo 1.00x). */
export function playedMix(state: Contested & Pick<RoomState, 'mix'>): MixSettings {
	const locks = mixLocks(state);
	if (!locks.vocals && !locks.tempo) return state.mix;
	return { ...state.mix, ...(locks.vocals ? { vocals: 0 } : {}), ...(locks.tempo ? { tempo: 1 } : {}) };
}

/** The tempo the song plays at: the host's, or 1.00x while Games holds it. */
export function playedRate(state: Contested & Pick<RoomState, 'mix'>): number {
	return mixLocks(state).tempo ? 1 : allowedRate(state.mix.tempo);
}
