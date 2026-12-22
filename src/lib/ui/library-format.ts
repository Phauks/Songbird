/** Wording for favorites, past nights and the recap, shared by the phone, admin and stage screens. */
import { NIGHT_GAP_MS } from '#lib/core/songs/library.ts';
import { language, regionalLanguage, startsLine } from '#lib/client/language.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

/** True while the night is still going (no song for less than NIGHT_GAP_MS). */
export function isTonight(night: { startedAt: number; lastAt?: number }, now: number): boolean {
	return now - (night.lastAt ?? night.startedAt) < NIGHT_GAP_MS;
}

/** "This session" while the session is still going, else "Friday, November 28" in the screen's language. */
export function nightLabel(night: { startedAt: number; lastAt?: number }, now: number): string {
	if (isTonight(night, now)) return m.library_tonight();
	return startsLine(new Date(night.startedAt).toLocaleDateString(regionalLanguage(), { weekday: 'long', day: 'numeric', month: 'long' }));
}

/** The local calendar day a time falls on, as a key ("2026-12-10") for grouping History by day. */
export function dayKey(at: number): string {
	const date = new Date(at);
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** "Friday, November 28" in the screen's language, with the year when it is not this year. */
export function dayLabel(at: number, now: number): string {
	const date = new Date(at);
	const sameYear = date.getFullYear() === new Date(now).getFullYear();
	return startsLine(date.toLocaleDateString(regionalLanguage(), { weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) }));
}

/** The start of the local day a time falls on, and of the day after, for queueing a day of History again. */
export function dayRange(at: number): { from: number; to: number } {
	const date = new Date(at);
	const from = new Date(date.getFullYear(), date.getMonth(), date.getDate());
	const to = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
	return { from: from.getTime(), to: to.getTime() };
}

/** "Wed, Dec 3". */
export function shortDate(at: number): string {
	return new Date(at).toLocaleDateString(regionalLanguage(), { weekday: 'short', day: 'numeric', month: 'short' });
}

export function timeOfDay(at: number): string {
	return new Date(at).toLocaleTimeString(regionalLanguage(), { hour: 'numeric', minute: '2-digit' });
}

/**
 * "Maya", "Priya and Sam", "Lee, Jonah, and Sam", joined the way the screen's language joins
 * lists (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/ListFormat).
 */
export function joinNames(names: readonly string[]): string {
	return new Intl.ListFormat(language(), { style: 'long', type: 'conjunction' }).format(names);
}

export function formatScore(score: number): string {
	return Math.round(score).toLocaleString(regionalLanguage());
}
