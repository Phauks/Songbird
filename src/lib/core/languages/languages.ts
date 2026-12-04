/**
 * Which language the TV and new phones use (approved language picker mockup, 2026-12-03; docs/languages.md).
 * Each screen keeps its own language. The host screen tells the room which language it is in,
 * so "Same as this host screen" works for the TV, and the host chooses whether new phones start
 * in their own language or the TV's. A guest's own choice on their phone always wins.
 *
 * Languages are BCP 47 tags such as "en", "pt-BR" or "zh-Hans"
 * (https://www.rfc-editor.org/info/bcp47). Core only checks their shape; each screen ignores a
 * tag it has no translation for.
 */

export type PhoneLanguage = 'own' | 'stage';

export interface LanguageSettings {
	/** The language the host screen is showing, reported by the host screen; null until it does. */
	host: string | null;
	/** The TV's language; null means the same as the host screen. */
	stage: string | null;
	/** What a phone shows before its guest picks a language. */
	phones: PhoneLanguage;
}

export const DEFAULT_LANGUAGES: LanguageSettings = { host: null, stage: null, phones: 'own' };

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
	if ('phones' in input) {
		if (input.phones !== 'own' && input.phones !== 'stage') return null;
		out.phones = input.phones;
	}
	return Object.keys(out).length ? out : null;
}

/** Fills in a room saved before languages existed, dropping anything malformed. */
export function upgradeLanguages(saved: unknown): LanguageSettings {
	return { ...DEFAULT_LANGUAGES, ...(parseLanguageSettings(saved) ?? {}) };
}

/** The TV's language, or null when nobody has said (the TV then follows its own computer). */
export function stageLanguage(settings: LanguageSettings): string | null {
	return settings.stage ?? settings.host;
}

/** The language a phone starts in before its guest picks one; null means the phone's own. */
export function phoneStartLanguage(settings: LanguageSettings): string | null {
	return settings.phones === 'stage' ? stageLanguage(settings) : null;
}
