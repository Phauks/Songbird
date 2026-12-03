/** Wording for favorites, past nights and the recap, shared by the phone, admin and stage screens. */
import { NIGHT_GAP_MS } from '#lib/core/library.ts';

/** "Tonight" while the night is still going, else "Friday 28 November". */
export function nightLabel(night: { startedAt: number; lastAt?: number }, now: number): string {
	const last = night.lastAt ?? night.startedAt;
	if (now - last < NIGHT_GAP_MS) return 'Tonight';
	return new Date(night.startedAt).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}

/** "Wed 3 Dec". */
export function shortDate(at: number): string {
	return new Date(at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

export function timeOfDay(at: number): string {
	return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** "Maya", "Priya and Sam", "Lee, Jonah and Sam". */
export function joinNames(names: readonly string[]): string {
	if (names.length <= 1) return names[0] ?? '';
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function formatScore(score: number): string {
	return Math.round(score).toLocaleString();
}

export function plural(count: number, one: string, many = `${one}s`): string {
	return `${count} ${count === 1 ? one : many}`;
}
