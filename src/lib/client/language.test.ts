import { describe, expect, it } from 'vitest';
import { language, listRows, nativeName, showRoomLanguage, startsLine, toLocaleOrNull } from './language.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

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
	it('names languages in their own words', () => {
		expect(nativeName('en')).toBe('English');
		expect(nativeName('es')).toBe('Español');
		expect(nativeName('ja')).toBe('日本語');
		expect(nativeName('ar')).toBe('العربية');
	});

	it('reads a select value as a language or "same as the device"', () => {
		expect(toLocaleOrNull('')).toBeNull();
		expect(toLocaleOrNull('en')).toBe('en');
		expect(toLocaleOrNull('es')).toBe('es');
		expect(toLocaleOrNull('xx')).toBeNull();
	});

	it('falls back to a language it has words for when the room asks for one it lacks', () => {
		showRoomLanguage('ko');
		expect(language()).toBe('en');
		showRoomLanguage(null);
		expect(language()).toBe('en');
	});

	it('words everything in Spanish when the room asks for it', () => {
		showRoomLanguage('es');
		expect(m.library_song_count({ count: 1 })).toBe('1 canción');
		expect(m.library_song_count({ count: 3 })).toBe('3 canciones');
		expect(m.phone_place_in_line({ place: 3 })).toBe('Puesto 3 en la cola');
		expect(listRows(['Ana', 'Inés']).map((row) => row.before)).toEqual(['', 'e']);
		expect(startsLine('viernes, 28 de noviembre')).toBe('Viernes, 28 de noviembre');
		showRoomLanguage(null);
	});
});
