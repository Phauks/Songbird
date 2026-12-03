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

/** A score with a fixed number of decimals, with the language's decimal mark. */
export function formatDecimal(value: number, digits: number): string {
	return new Intl.NumberFormat(state.current, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}
