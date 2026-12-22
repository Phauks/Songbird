/**
 * The language this screen shows (docs/languages.md). Each screen is its own page, so a guest's
 * phone and the TV can differ.
 *
 * Paraglide's message functions read the language through `getLocale()`. Pointing that at a
 * Svelte `$state` makes every `m.name()` on screen update in place when the language changes,
 * so the stage never reloads mid-song (https://paraglidejs.com/basics).
 *
 * The pick made on this device is kept here, not by Paraglide: Paraglide's localStorage strategy
 * saves whatever language it first detects, so "Device default" could not be told apart from
 * a real pick.
 */
import { LANGUAGE_COOKIE, regionalTag } from '#lib/core/languages/languages.ts';
import { baseLocale, extractLocaleFromNavigator, getLocale, getTextDirection, locales, overwriteGetLocale, toLocale, type Locale } from '#lib/paraglide/runtime.js';

/** This device's pick: a language code, or "device" once someone chose "Device default". */
const STORAGE_KEY = 'SONGBIRD_LANGUAGE';
const DEVICE = 'device';

function stored(): string | null {
	try {
		return globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
	} catch {
		return null;
	}
}

function store(value: string): void {
	try {
		globalThis.localStorage?.setItem(STORAGE_KEY, value);
	} catch {
		// Storage blocked (a private window, say): the pick lasts until the page closes.
	}
}

/**
 * Tells the relay the language picked here, for the pages it makes itself (LANGUAGE_COOKIE), or
 * clears it (null). Written again on every visit, because Safari keeps a cookie written by a
 * script for 7 days (https://webkit.org/tracking-prevention/).
 */
function tellRelay(locale: Locale | null): void {
	if (typeof document === 'undefined') return;
	document.cookie = `${LANGUAGE_COOKIE}=${locale ?? ''}; Path=/; SameSite=Lax; Max-Age=${locale ? 400 * 24 * 60 * 60 : 0}`;
}

const saved = stored();
const savedLocale = saved && saved !== DEVICE ? (toLocale(saved) ?? null) : null;
const state = $state({ current: savedLocale ?? getLocale(), chosen: savedLocale });
overwriteGetLocale(() => state.current);
tellRelay(savedLocale);

export { locales, type Locale };

/** The screen's language, reactive. */
export function language(): Locale {
	return state.current;
}

/** The tag for `Intl`: the screen's language as the device's own region writes numbers, dates and prices. */
export function regionalLanguage(): string {
	return regionalTag(state.current, globalThis.navigator?.languages ?? []);
}

/** Sets `<html lang dir>` so screen readers, fonts and right-to-left layout follow the language. */
export function applyLanguage(doc: Document = document): void {
	doc.documentElement.lang = state.current;
	doc.documentElement.dir = getTextDirection(state.current);
}

/** Switches this screen's language and remembers it on this device. */
export function changeLanguage(locale: Locale): void {
	store(locale);
	tellRelay(locale);
	state.current = locale;
	state.chosen = locale;
	if (typeof document !== 'undefined') applyLanguage();
}

/** The language picked on this device, or null when it follows the device ("Device default"). */
export function chosenLanguage(): Locale | null {
	return state.chosen;
}

/** The device's own language when Songbird has it, else English. */
export function deviceLanguage(): Locale {
	try {
		return extractLocaleFromNavigator() ?? baseLocale;
	} catch {
		return baseLocale;
	}
}

/** Forgets this device's pick, so the screen follows the device's own language again. */
export function followDevice(): void {
	store(DEVICE);
	tellRelay(null);
	state.chosen = null;
	state.current = deviceLanguage();
}

/**
 * Shows the language the room asked for, without remembering it on this device. Only the stage
 * does this: it uses the room's TV language. A language Songbird has no words for yet falls back
 * to the device's own. Phones never follow the room; they use their own pick or the device's.
 */
export function showRoomLanguage(tag: string | null): void {
	state.current = (tag ? toLocale(tag) : undefined) ?? deviceLanguage();
}

/**
 * A name or date from `Intl` that starts a line, with a capital first letter. `Intl` writes them
 * for the middle of a sentence, and Spanish and many others use small letters there: "español",
 * "viernes, 28 de noviembre".
 */
export function startsLine(text: string, code: string = state.current): string {
	const [first = '', ...rest] = text;
	return first.toLocaleUpperCase(code) + rest.join('');
}

/** A language's name in that language itself, as it starts a line: "English", "Español", "日本語", "العربية". */
export function nativeName(code: string): string {
	try {
		return startsLine(new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code, code);
	} catch {
		return code;
	}
}

/** "45%" in English, "45 %" in French. */
export function formatPercent(share: number): string {
	return new Intl.NumberFormat(regionalLanguage(), { style: 'percent', maximumFractionDigits: 0 }).format(share);
}

/** A whole number with its sign shown unless it is zero (+2, 0, -3), in the language's digits. */
export function formatSigned(value: number): string {
	return new Intl.NumberFormat(regionalLanguage(), { signDisplay: 'exceptZero', maximumFractionDigits: 0 }).format(value);
}

/** A score with a fixed number of decimals, with the language's decimal mark. */
export function formatDecimal(value: number, digits: number): string {
	return new Intl.NumberFormat(regionalLanguage(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

/** Names joined as a list in the screen's language: "Guitar and Piano", "Gitarre und Klavier". */
export function formatList(names: readonly string[]): string {
	return new Intl.ListFormat(state.current, { type: 'conjunction' }).format(names);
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

/** A language Songbird has words for, from a select's value, or null for "same as the device". */
export function toLocaleOrNull(value: string): Locale | null {
	return value ? (toLocale(value) ?? null) : null;
}

/** "$0.06", "0,06 $US": US dollars, the currency GPU rental sites charge in. */
export function formatDollars(value: number, maxDigits = 2): string {
	return new Intl.NumberFormat(regionalLanguage(), {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: 2,
		maximumFractionDigits: Math.max(2, maxDigits)
	}).format(value);
}
