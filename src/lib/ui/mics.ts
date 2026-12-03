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
 * What a singer's row says, as on the WhoSings board. During a song, `pitch` is the singer's
 * latest pitch reading from the live score (null when silent or between notes), so the row
 * says "Hearing them" or "Quiet"; otherwise it says whether the mic is ready to score.
 */
export function micStatus(mic: Mic | undefined, pitch?: number | null): { text: string; color: string } {
	if (!mic) return { text: 'Not scored', color: 'var(--muted)' };
	if (mic.delay === null) return { text: 'Needs delay check', color: 'var(--gold)' };
	if (pitch === undefined) return { text: 'Ready', color: '#7bffb0' };
	return pitch === null ? { text: 'Quiet', color: 'var(--gold)' } : { text: 'Hearing them', color: '#7bffb0' };
}
