/**
 * The Soundstage side panel: Up next and song facts take turns in one card, so facts stay out of
 * the singing space (Trevor, 2026-12-05: "The right sidebar can alternate between the queue and
 * facts"; mockup approved the same day). Worked out from the clock alone, so every Soundstage
 * agrees with no extra messages.
 */

/** Seconds each turn lasts. Our own choice in the approved mockup: long enough to read a fact. */
export const SIDE_TURN_SECONDS = 20;

export type SideTurn = 'upNext' | 'fact';

export interface SidePanel {
	turn: SideTurn;
	/** Which fact to show, counting fact turns from 0; the caller wraps it round its list. */
	factIndex: number;
	/** How far through this turn, 0 to 1, for the two turn bars. */
	progress: number;
	/** Whether the panel takes turns at all, so the turn bars only show when it does. */
	alternates: boolean;
}

/**
 * What the side panel shows `seconds` into the clock. With Up next and facts both on it starts
 * on a fact and swaps every `turnSeconds`; with only one of them it stays on that one, and with
 * only facts a new fact shows each turn. Null when there is nothing to show. Facts come first so
 * the short times that have them (a song's first 30 seconds, the get-ready countdown) show one.
 */
export function sidePanel(seconds: number, upNext: boolean, factCount: number, turnSeconds = SIDE_TURN_SECONDS): SidePanel | null {
	const turnLength = Math.max(1, turnSeconds);
	const step = Math.floor(Math.max(0, seconds) / turnLength);
	const progress = (Math.max(0, seconds) % turnLength) / turnLength;
	const facts = factCount > 0;
	if (!upNext && !facts) return null;
	if (!facts) return { turn: 'upNext', factIndex: 0, progress, alternates: false };
	if (!upNext) return { turn: 'fact', factIndex: step, progress, alternates: false };
	return { turn: step % 2 === 0 ? 'fact' : 'upNext', factIndex: Math.floor(step / 2), progress, alternates: true };
}
