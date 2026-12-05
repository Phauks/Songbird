import type { Mic } from '#lib/core/room/queue.ts';
import type { MicFx } from '#lib/core/sound/mic-fx.ts';
import { m } from '#lib/paraglide/messages.js';

/** Dot colours for singer slots, from the approved WhoSings board (2026-12-03). */
export const SLOT_COLORS = ['#49b6ff', '#ff9f43', '#ff6fae', '#3ad1c6'] as const;

/**
 * A mic's name in the screen's language. Core leaves the label empty for a mic nobody has named
 * (src/lib/core/room/queue.ts); rooms saved before that still say "Mic 1", which is worded here too.
 */
export function micName(mic: Mic): string {
	if (mic.kind === 'phone') return mic.singer ? m.mic_phone_of({ name: mic.singer }) : m.mic_phone();
	const numbered = /^Mic (\d+)$/.exec(mic.label);
	if (mic.label && !numbered) return mic.label;
	return m.mic_numbered({ number: numbered ? Number(numbered[1]) : (mic.channel ?? 0) + 1 });
}

/** "Mic 1 (input 1)" for a wired mic, "Ana's phone (phone)" for a phone. */
export function micTitle(mic: Mic): string {
	if (mic.kind === 'phone') return m.mic_title_phone({ label: micName(mic) });
	return mic.channel === undefined ? micName(mic) : m.mic_title_input({ label: micName(mic), number: mic.channel + 1 });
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

/**
 * The latest pitch heard on a mic during the song on stage, from the live score; undefined when
 * that song is not being scored.
 */
export function livePitch(
	scores: { entryId: string; mics: Record<string, { midi?: number | null }> } | null | undefined,
	entryId: string | undefined,
	micId: string
): number | null | undefined {
	if (!scores || scores.entryId !== entryId) return undefined;
	return scores.mics[micId]?.midi;
}

/** Names for a mic's sound settings, shared by its card in the mixer and its Settings section. */
export const SPACE_LABELS: Record<MicFx['space'], () => string> = {
	room: m.mix_space_room,
	hall: m.mix_space_hall,
	stadium: m.mix_space_stadium
};
export const SPEED_LABELS: Record<MicFx['echoSpeed'], () => string> = {
	quick: m.monitor_speed_quick,
	medium: m.monitor_speed_medium,
	slow: m.monitor_speed_slow
};
export const COMPRESSION_LABELS: Record<MicFx['compressor'], () => string> = {
	off: m.monitor_compression_off,
	light: m.monitor_compression_light,
	strong: m.monitor_compression_strong
};
