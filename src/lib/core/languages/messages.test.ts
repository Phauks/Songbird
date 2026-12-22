import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8')) as Record<string, unknown>;
const { baseLocale, locales } = read('project.inlang/settings.json') as { baseLocale: string; locales: string[] };

/** One message's texts. A plural message holds its texts in a list. */
function textsOf(value: unknown): string[] {
	if (typeof value === 'string') return [value];
	if (Array.isArray(value)) return value.flatMap(textsOf);
	if (value && typeof value === 'object')
		return Object.entries(value).flatMap(([key, inner]) => (key === 'declarations' || key === 'selectors' ? [] : textsOf(inner)));
	return [];
}

/** Every message of a language, by name. */
function messagesIn(locale: string): Map<string, string[]> {
	return new Map(
		Object.entries(read(`messages/${locale}.json`))
			.filter(([name]) => !name.startsWith('$'))
			.map(([name, value]) => [name, textsOf(value)])
	);
}

/** The values and markup a message uses: "{name}", "{#strong}", "{/strong}". */
const slots = (texts: string[]) => [...new Set(texts.flatMap((text) => text.match(/\{[^}]*\}/g) ?? []))].sort();

const english = messagesIn(baseLocale);

describe.each(locales)('screen text in %s', (locale) => {
	const messages = messagesIn(locale);

	// docs/writing.md: no em dash, pipe or middle dot in text people see (Trevor, CLAUDE.md, and
	// 2026-12-09: "audit all uses of the middle dot"). Words, a comma, a colon or two sentences instead.
	it('has no em dash, pipe or middle dot', () => {
		expect(messages.size).toBeGreaterThan(2000);
		expect([...messages].filter(([, texts]) => texts.some((text) => /[—|·•]/.test(text)))).toEqual([]);
	});

	// Paraglide shows the English text for a missing message, so nothing else would point one out.
	it('has the same messages as English, each with the same values and markup', () => {
		expect([...english.keys()].filter((name) => !messages.has(name)), 'missing').toEqual([]);
		expect([...messages.keys()].filter((name) => !english.has(name)), 'not in English').toEqual([]);
		expect([...messages].filter(([name, texts]) => slots(texts).join() !== slots(english.get(name)!).join())).toEqual([]);
	});

	it('has text in every message', () => {
		expect([...messages].filter(([, texts]) => !texts.length || texts.some((text) => !text.trim()))).toEqual([]);
	});
});

describe('Spanish', () => {
	it('opens every question and exclamation', () => {
		const count = (text: string, mark: string) => text.split(mark).length;
		const odd = [...messagesIn('es')].filter(([, texts]) => texts.some((text) => count(text, '¿') !== count(text, '?') || count(text, '¡') !== count(text, '!')));
		expect(odd).toEqual([]);
	});
});
