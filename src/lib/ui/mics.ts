import type { Mic } from '#lib/core/queue.ts';

/** Dot colours for singer slots, from the approved WhoSings board (2026-12-03). */
export const SLOT_COLORS = ['#49b6ff', '#ff9f43', '#ff6fae', '#3ad1c6'] as const;

/** "Mic 1 (input 1)" for a wired mic, "Mic 3 (phone)" for a phone. */
export function micTitle(mic: Mic): string {
	if (mic.kind === 'phone') return `${mic.label} (phone)`;
	return mic.channel === undefined ? mic.label : `${mic.label} (input ${mic.channel + 1})`;
}

/** "Delay 41 ms" once the beep check has run. */
export function delayText(mic: Mic): string {
	return mic.delay === null ? 'Delay not checked yet' : `Delay ${Math.round(mic.delay * 1000)} ms`;
}

/**
 * What a singer's row says. "Hearing them" and "Quiet" from the board need live mic levels,
 * which come with the mic input work; until then this says whether the mic is ready to score.
 */
export function micStatus(mic: Mic | undefined): { text: string; color: string } {
	if (!mic) return { text: 'Not scored', color: 'var(--muted)' };
	if (mic.delay === null) return { text: 'Needs delay check', color: 'var(--gold)' };
	return { text: 'Ready', color: '#7bffb0' };
}
