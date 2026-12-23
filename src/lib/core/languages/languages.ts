/**
 * Which language the TV uses (approved language picker mockup, 2026-12-03; docs/languages.md).
 * Each screen keeps its own language, its device's own unless picked. The host screen still tells
 * the room which language it is in. Guests always start in their own device's
 * language and can change it on their phone; the host has no setting for them (Trevor, 2026-12-04).
 *
 * Languages are BCP 47 tags such as "en", "pt-BR" or "zh-Hans"
 * (https://www.rfc-editor.org/info/bcp47). Core only checks their shape; each screen ignores a
 * tag it has no translation for.
 */

export interface LanguageSettings {
	/** The language the host screen is showing, reported by the host screen; null until it does. */
	host: string | null;
	/** The Soundstage's language; null means its own device's language. */
	stage: string | null;
}

export const DEFAULT_LANGUAGES: LanguageSettings = { host: null, stage: null };

/** A language tag of a sane shape: "en", "pt-BR", "zh-Hans", "es-419". */
export function isLanguageTag(value: unknown): value is string {
	return typeof value === 'string' && value.length <= 35 && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(value);
}

/** A change from the host screen, or null when any part of it is malformed. */
export function parseLanguageSettings(value: unknown): Partial<LanguageSettings> | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<LanguageSettings> = {};
	for (const key of ['host', 'stage'] as const)
		if (key in input) {
			if (input[key] !== null && !isLanguageTag(input[key])) return null;
			out[key] = input[key] as string | null;
		}
	return Object.keys(out).length ? out : null;
}

/** Fills in a room saved before languages existed, dropping anything malformed. */
export function upgradeLanguages(saved: unknown): LanguageSettings {
	return { ...DEFAULT_LANGUAGES, ...(parseLanguageSettings(saved) ?? {}) };
}

/**
 * The cookie that carries the language picked on this device to the relay, whose own pages (the
 * room-code page, the sign-in pages and the sign-in email) are made before any script runs. The
 * pick itself stays in the browser's storage (src/lib/client/language.svelte.ts).
 */
export const LANGUAGE_COOKIE = 'songbird_language';

/**
 * The `document.cookie` text that saves a pick, or clears it (null, "Device default"). Written
 * again on every visit, because Safari keeps a cookie written by a script for 7 days
 * (https://webkit.org/tracking-prevention/).
 */
export function languageCookie(picked: string | null): string {
	return `${LANGUAGE_COOKIE}=${picked ?? ''}; Path=/; SameSite=Lax; Max-Age=${picked ? 400 * 24 * 60 * 60 : 0}`;
}

/**
 * Where the browser's storage keeps this device's pick: a language code, or DEVICE_LANGUAGE once
 * someone chose "Device default". The app and the relay's room-code page both write it.
 */
export const LANGUAGE_STORAGE_KEY = 'SONGBIRD_LANGUAGE';
export const DEVICE_LANGUAGE = 'device';

/**
 * A name or date from `Intl` that starts a line, with a capital first letter. `Intl` writes them
 * for the middle of a sentence, and Spanish and many others use small letters there: "español",
 * "viernes, 28 de noviembre".
 */
export function startsLine(text: string, code: string): string {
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

/** The language Songbird has for a tag: the tag itself, else its base language ("es" for "es-MX"). */
function supported(tag: string, available: readonly string[]): string | undefined {
	const wanted = tag.trim().toLowerCase();
	const find = (name: string) => available.find((language) => language.toLowerCase() === name);
	return find(wanted) ?? find(wanted.split('-')[0]);
}

/**
 * The language for a page the relay makes: the one picked on the device, else the first of the
 * device's own languages Songbird has, else the first available. `accept` is the Accept-Language
 * header, whose languages carry a weight from 0 to 1, 1 when left out; 0 means "not this one"
 * (https://www.rfc-editor.org/rfc/rfc9110#name-accept-language).
 */
export function requestLanguage(picked: string | null, accept: string | null, available: readonly string[]): string {
	const pick = picked ? supported(picked, available) : undefined;
	if (pick) return pick;
	const wanted = (accept ?? '')
		.split(',')
		.map((entry) => {
			const [tag, ...parameters] = entry.split(';');
			const weight = parameters.map((p) => /^\s*q\s*=\s*([\d.]+)\s*$/i.exec(p)?.[1]).find((q) => q !== undefined);
			return { tag, weight: weight === undefined ? 1 : Number(weight) };
		})
		.filter(({ weight }) => weight > 0)
		.sort((a, b) => b.weight - a.weight);
	for (const { tag } of wanted) {
		const language = supported(tag, available);
		if (language) return language;
	}
	return available[0];
}

/**
 * The tag numbers, dates, times and prices are written for: the screen's language as it is
 * written where the device is. Spanish differs by country: $0.30 is "$0.30" in the United States
 * and "0,30 US$" in Spain (Unicode CLDR, through `Intl`). A device's tag in the same language
 * gives the region first, then any tag with a region (Spanish picked on a device set to en-US).
 */
export function regionalTag(language: string, deviceTags: readonly string[]): string {
	const regions = deviceTags.flatMap((tag) => {
		try {
			const locale = new Intl.Locale(tag);
			return locale.region ? [{ language: locale.language, region: locale.region }] : [];
		} catch {
			return [];
		}
	});
	const base = new Intl.Locale(language);
	const region = base.region ?? (regions.find((r) => r.language === base.language) ?? regions[0])?.region;
	return region ? new Intl.Locale(language, { region }).toString() : language;
}

/**
 * The Soundstage's language, or null for its own device's language (Trevor, 2026-12-05: "for
 * soundstage, also just have device default"), the same as the Host Screen picker.
 */
export function stageLanguage(settings: LanguageSettings): string | null {
	return settings.stage;
}
