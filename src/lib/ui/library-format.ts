/** Wording for favorites, past nights and the recap, shared by the phone, admin and stage screens. */
import { NIGHT_GAP_MS } from '#lib/core/songs/library.ts';
import { language } from '#lib/client/language.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

/** True while the night is still going (no song for less than NIGHT_GAP_MS). */
export function isTonight(night: { startedAt: number; lastAt?: number }, now: number): boolean {
	return now - (night.lastAt ?? night.startedAt) < NIGHT_GAP_MS;
}

/** "This session" while the session is still going, else "Friday, November 28" in the screen's language. */
export function nightLabel(night: { startedAt: number; lastAt?: number }, now: number): string {
	if (isTonight(night, now)) return m.library_tonight();
	return new Date(night.startedAt).toLocaleDateString(language(), { weekday: 'long', day: 'numeric', month: 'long' });
}

/** "Wed, Dec 3". */
export function shortDate(at: number): string {
	return new Date(at).toLocaleDateString(language(), { weekday: 'short', day: 'numeric', month: 'short' });
}

export function timeOfDay(at: number): string {
	return new Date(at).toLocaleTimeString(language(), { hour: 'numeric', minute: '2-digit' });
}

/**
 * "Maya", "Priya and Sam", "Lee, Jonah, and Sam", joined the way the screen's language joins
 * lists (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/ListFormat).
 */
export function joinNames(names: readonly string[]): string {
	return new Intl.ListFormat(language(), { style: 'long', type: 'conjunction' }).format(names);
}

export function formatScore(score: number): string {
	return Math.round(score).toLocaleString(language());
}
