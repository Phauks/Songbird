import type { Mic } from '#lib/core/queue.ts';
import { m } from '#lib/paraglide/messages.js';

/** Dot colours for singer slots, from the approved WhoSings board (2026-12-03). */
export const SLOT_COLORS = ['#49b6ff', '#ff9f43', '#ff6fae', '#3ad1c6'] as const;

/** "Mic 1 (input 1)" for a wired mic, "Mic 3 (phone)" for a phone. */
export function micTitle(mic: Mic): string {
	if (mic.kind === 'phone') return m.mic_title_phone({ label: mic.label });
	return mic.channel === undefined ? mic.label : m.mic_title_input({ label: mic.label, number: mic.channel + 1 });
}

/** "Delay 41 ms" once the beep check has run. */
export function delayText(mic: Mic): string {
	return mic.delay === null ? m.mic_delay_unchecked() : m.mic_delay({ ms: Math.round(mic.delay * 1000) });
}

/**
 * What a singer's row says, as on the WhoSings board. During a song, `pitch` is the singer's
 * latest pitch reading from the live score (null when silent or between notes), so the row
 * says "Hearing them" or "Quiet"; otherwise it says whether the mic is ready to score.
 */
export function micStatus(mic: Mic | undefined, pitch?: number | null): { text: string; color: string } {
	if (!mic) return { text: m.mic_status_not_scored(), color: 'var(--muted)' };
	if (mic.delay === null) return { text: m.mic_status_needs_delay(), color: 'var(--gold)' };
	if (pitch === undefined) return { text: m.mic_status_ready(), color: '#7bffb0' };
	return pitch === null ? { text: m.mic_status_quiet(), color: 'var(--gold)' } : { text: m.mic_status_hearing(), color: '#7bffb0' };
}
