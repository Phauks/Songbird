/**
 * The language this screen shows (docs/languages.md). Each screen is its own page, so a guest's
 * phone and the TV can differ.
 *
 * Paraglide's message functions read the language through `getLocale()`. Pointing that at a
 * Svelte `$state` makes every `m.name()` on screen update in place when the language changes,
 * so the stage never reloads mid-song (https://paraglidejs.com/basics).
 *
 * The pick made on this device is kept here, not by Paraglide: Paraglide's localStorage strategy
 * saves whatever language it first detects, so "Same as this phone" could not be told apart from
 * a real pick, and a room's starting language would never apply.
 */
import {
  baseLocale,
  extractLocaleFromNavigator,
  getLocale,
  getTextDirection,
  locales,
  overwriteGetLocale,
  toLocale,
  type Locale,
} from "#lib/paraglide/runtime.js";

/** This device's pick: a language code, or "device" once someone chose "Same as this phone". */
const STORAGE_KEY = "SONGBIRD_LANGUAGE";
const DEVICE = "device";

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

const saved = stored();
const savedLocale =
  saved && saved !== DEVICE ? (toLocale(saved) ?? null) : null;
const state = $state({
  current: savedLocale ?? getLocale(),
  chosen: savedLocale,
  followsDevice: saved === DEVICE,
});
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
  store(locale);
  state.current = locale;
  state.chosen = locale;
  state.followsDevice = false;
  if (typeof document !== "undefined") applyLanguage();
}

/** The language picked on this device, or null when it follows the device ("Same as this phone"). */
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
  state.chosen = null;
  state.followsDevice = true;
  state.current = deviceLanguage();
}

/**
 * Shows a language the room asked for, without remembering it on this device. The stage uses the
 * room's TV language; a phone uses the room's starting language only until its guest picks one.
 * A guest who picked "Same as this phone" keeps the device's language. A language Songbird has
 * no words for yet falls back to the device's own.
 */
export function showRoomLanguage(
  tag: string | null,
  { overChoice = false } = {},
): void {
  if (!overChoice && state.chosen) state.current = state.chosen;
  else if (!overChoice && state.followsDevice) state.current = deviceLanguage();
  else state.current = (tag ? toLocale(tag) : undefined) ?? deviceLanguage();
}

/** A language's name in that language itself: "English", "日本語", "العربية". */
export function nativeName(code: string): string {
  try {
    return new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** A language's name in this screen's language: "Japanese" on an English screen. */
export function localName(code: string): string {
  try {
    return (
      new Intl.DisplayNames([state.current], { type: "language" }).of(code) ??
      code
    );
  } catch {
    return code;
  }
}

/** "45%" in English, "45 %" in French. */
export function formatPercent(share: number): string {
  return new Intl.NumberFormat(state.current, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(share);
}

/** A whole number with its sign shown unless it is zero (+2, 0, -3), in the language's digits. */
export function formatSigned(value: number): string {
	return new Intl.NumberFormat(state.current, { signDisplay: 'exceptZero', maximumFractionDigits: 0 }).format(value);
}

/** A score with a fixed number of decimals, with the language's decimal mark. */
export function formatDecimal(value: number, digits: number): string {
  return new Intl.NumberFormat(state.current, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/**
 * A list of names split for showing each name on its own (with a colour dot, say): each row has
 * the joining word before it ("and", "y", "und") and any punctuation after it, in the screen's
 * language (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/ListFormat/formatToParts).
 */
export function listRows(
  names: readonly string[],
): { name: string; before: string; after: string }[] {
  const parts = new Intl.ListFormat(state.current, {
    type: "conjunction",
  }).formatToParts(names);
  const rows: { name: string; before: string; after: string }[] = [];
  let pending = "";
  for (const part of parts) {
    if (part.type === "element") {
      rows.push({ name: part.value, before: pending, after: "" });
      pending = "";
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
  return new Intl.NumberFormat(state.current, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: Math.max(2, maxDigits),
  }).format(value);
}
