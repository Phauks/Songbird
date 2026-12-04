/**
 * The language this screen shows (docs/languages.md). Each screen is its own page, so a guest's
 * phone and the TV can differ.
 *
 * Paraglide's message functions read the language through `getLocale()`. Pointing that at a
 * Svelte `$state` makes every `m.name()` on screen update in place when the language changes,
 * so the stage never reloads mid-song. Paraglide documents `setLocale(..., { reload: false })`
 * for exactly this kind of live workspace (https://paraglidejs.com/basics).
 */
import { getLocale, getTextDirection, locales, overwriteGetLocale, setLocale, type Locale } from '#lib/paraglide/runtime.js';

const state = $state({ current: getLocale() });
overwriteGetLocale(() => state.current);

export { locales, type Locale };

/** The screen's language, reactive. */
export function language(): Locale {
	return state.current;
}

/** Sets `<html lang dir>` so screen readers, fonts and right-to-left layout follow the language. */
export function applyLanguage(doc: Document = document): void {
	doc.documentElement.lang = state.current;
	doc.documentElement.dir = getTextDirection(state.current);
}

/** Switches this screen's language and remembers it on this device. */
export function changeLanguage(locale: Locale): void {
	setLocale(locale, { reload: false });
	state.current = locale;
	if (typeof document !== 'undefined') applyLanguage();
}

/** "45%" in English, "45 %" in French. */
export function formatPercent(share: number): string {
	return new Intl.NumberFormat(state.current, { style: 'percent', maximumFractionDigits: 0 }).format(share);
}

/** A whole number with its sign shown unless it is zero (+2, 0, -3), in the language's digits. */
export function formatSigned(value: number): string {
	return new Intl.NumberFormat(state.current, { signDisplay: 'exceptZero', maximumFractionDigits: 0 }).format(value);
}

/** A score with a fixed number of decimals, with the language's decimal mark. */
export function formatDecimal(value: number, digits: number): string {
	return new Intl.NumberFormat(state.current, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

/**
 * A list of names split for showing each name on its own (with a colour dot, say): each row has
 * the joining word before it ("and", "y", "und") and any punctuation after it, in the screen's
 * language (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/ListFormat/formatToParts).
 */
export function listRows(names: readonly string[]): { name: string; before: string; after: string }[] {
	const parts = new Intl.ListFormat(state.current, { type: 'conjunction' }).formatToParts(names);
	const rows: { name: string; before: string; after: string }[] = [];
	let pending = '';
	for (const part of parts) {
		if (part.type === 'element') {
			rows.push({ name: part.value, before: pending, after: '' });
			pending = '';
			continue;
		}
		// ", and " becomes "," after the name before it and "and" before the next one.
		const match = /^(\p{P}*)\s*(.*?)\s*$/u.exec(part.value);
		if (rows.length && match?.[1]) rows[rows.length - 1].after += match[1];
		pending = match?.[2] ?? part.value.trim();
	}
	return rows;
}
