import { describe, expect, it } from 'vitest';
import { language, listRows, localName, nativeName, showRoomLanguage, toLocaleOrNull } from './language.svelte.ts';

describe('listRows', () => {
	it('splits joining words from punctuation', () => {
		expect(listRows(['Ana'])).toEqual([{ name: 'Ana', before: '', after: '' }]);
		expect(listRows(['Ana', 'Bo'])).toEqual([
			{ name: 'Ana', before: '', after: '' },
			{ name: 'Bo', before: 'and', after: '' }
		]);
		expect(listRows(['Ana', 'Bo', 'Cy']).map((row) => `${row.before}|${row.name}${row.after}`)).toEqual(['|Ana,', '|Bo,', 'and|Cy']);
	});
});

describe('language picker helpers', () => {
	it('names languages in their own words and in this screen', () => {
		expect(nativeName('ja')).toBe('日本語');
		expect(nativeName('ar')).toBe('العربية');
		expect(localName('ja')).toBe('Japanese');
	});

	it('reads a select value as a language or "same as the device"', () => {
		expect(toLocaleOrNull('')).toBeNull();
		expect(toLocaleOrNull('en')).toBe('en');
		expect(toLocaleOrNull('xx')).toBeNull();
	});

	it('falls back to a language it has words for when the room asks for one it lacks', () => {
		showRoomLanguage('ko', { overChoice: true });
		expect(language()).toBe('en');
		showRoomLanguage(null);
		expect(language()).toBe('en');
	});
});
