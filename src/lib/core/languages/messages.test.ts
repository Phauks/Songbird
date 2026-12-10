import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Every piece of text in messages/en.json, with its name. Plural messages hold their texts in a list. */
function texts(): [string, string][] {
	const messages = JSON.parse(readFileSync(new URL('../../../../messages/en.json', import.meta.url), 'utf8')) as Record<string, unknown>;
	const out: [string, string][] = [];
	const walk = (name: string, value: unknown) => {
		if (typeof value === 'string') out.push([name, value]);
		else if (Array.isArray(value)) for (const item of value) walk(name, item);
		else if (value && typeof value === 'object')
			for (const [key, inner] of Object.entries(value)) if (key !== 'declarations' && key !== 'selectors') walk(name, inner);
	};
	for (const [name, value] of Object.entries(messages)) if (!name.startsWith('$')) walk(name, value);
	return out;
}

describe('screen text', () => {
	// docs/writing.md: no em dash, pipe or middle dot in text people see (Trevor, CLAUDE.md, and
	// 2026-12-09: "audit all uses of the middle dot"). Words, a comma, a colon or two sentences instead.
	it('has no em dash, pipe or middle dot', () => {
		expect(texts().length).toBeGreaterThan(2000);
		const found = texts().filter(([, text]) => /[—|·•]/.test(text));
		expect(found).toEqual([]);
	});
});
