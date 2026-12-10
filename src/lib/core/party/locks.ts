/**
 * The fairness lock (Games): while a song is a contest, the host's "No guide vocals in contests"
 * keeps the lead vocals silent, so nobody is ranked with the original singer in their mic.
 *
 * The lock changes what plays, never the host's own mix (RoomState.mix): the Lead level the host
 * set stays in the room and is heard again when the contest ends or the lock is switched off.
 * Before 2026-12-10 the lock overwrote the mix, so with Games on the Lead fader sprang back and
 * the host's level was lost for the rest of the room (Trevor, 2026-12-09: "mixer settings are hard
 * to change with Games on").
 *
 * Games holds nothing else. It held the tempo at 1.00x until 2026-12-10 (Trevor: "games should not
 * lock tempo and key"), so tempo and key are always the host's. Pure TypeScript.
 */
import type { MixSettings, RoomState } from '../room/queue.ts';
import { contests, partyOn } from './settings.ts';

type Contested = Pick<RoomState, 'party' | 'nowPlaying'>;

/**
 * Whether the song now is a contest, so the fairness lock applies: songs are ranked, teams or
 * King of the stage are playing, or a battle is on stage.
 */
export function contest(state: Contested): boolean {
	return contests(state.party) || (partyOn(state.party) && !!state.nowPlaying?.battle);
}

/** Which of the mixer's controls Games holds now. */
export interface MixLocks {
	/** The lead vocals play at 0, whatever the Lead fader says. */
	vocals: boolean;
}

export function mixLocks(state: Contested): MixLocks {
	return { vocals: contest(state) && state.party.noGuide };
}

/** The mix as it plays: the host's own, with what Games holds (lead vocals 0). */
export function playedMix(state: Contested & Pick<RoomState, 'mix'>): MixSettings {
	return mixLocks(state).vocals ? { ...state.mix, vocals: 0 } : state.mix;
}
