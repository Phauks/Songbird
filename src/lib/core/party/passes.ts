/**
 * Passes (party games): each person's few chances tonight to spin their Roulette song again or
 * drop a twist (roulette.ts, twists.ts), as UltraStar Deluxe's jokers and SingStar Party's Shuffle
 * Token did (party modes design). Pure TypeScript.
 */
import { normalizeName, type RoomState } from '../room/queue.ts';

/** Passes a person has left tonight. */
export function passesLeft(state: Pick<RoomState, 'party' | 'roulette'>, name: string): number {
	return Math.max(0, state.party.passes - (state.roulette.passesUsed[normalizeName(name).toLowerCase()] ?? 0));
}

/** The room with one more of a person's passes used. */
export function usePass(state: RoomState, name: string): RoomState {
	const key = normalizeName(name).toLowerCase();
	const used = { ...state.roulette.passesUsed, [key]: (state.roulette.passesUsed[key] ?? 0) + 1 };
	return { ...state, roulette: { ...state.roulette, passesUsed: used } };
}
