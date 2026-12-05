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
 * The Soundstage's language, or null for its own device's language (Trevor, 2026-12-05: "for
 * soundstage, also just have device default"), the same as the Host Screen picker.
 */
export function stageLanguage(settings: LanguageSettings): string | null {
	return settings.stage;
}
