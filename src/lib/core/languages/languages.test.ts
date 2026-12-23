import { describe, expect, it } from 'vitest';
import { parseClientMessage } from '../room/protocol.ts';
import { emptyRoom, upgradeRoom } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { DEFAULT_LANGUAGES, isLanguageTag, languageCookie, nativeName, parseLanguageSettings, regionalTag, requestLanguage, stageLanguage, upgradeLanguages } from './languages.ts';

describe('language settings', () => {
	it('accepts language tags and refuses anything else', () => {
		for (const tag of ['en', 'pt-BR', 'zh-Hans', 'es-419', 'fil']) expect(isLanguageTag(tag), tag).toBe(true);
		for (const tag of ['', 'EN', 'english', 'en_US', 'en-', '<script>', 7, null]) expect(isLanguageTag(tag), String(tag)).toBe(false);
	});

	it('parses a change from the host screen', () => {
		expect(parseLanguageSettings({ stage: 'ja' })).toEqual({ stage: 'ja' });
		expect(parseLanguageSettings({ stage: null })).toEqual({ stage: null });
		expect(parseLanguageSettings({ host: 'xx_YY' })).toBeNull();
		expect(parseLanguageSettings({ phones: 'stage' })).toBeNull();
		expect(parseLanguageSettings({})).toBeNull();
	});

	it('gives the Soundstage its own device language unless the host picks one', () => {
		expect(stageLanguage(DEFAULT_LANGUAGES)).toBeNull();
		expect(stageLanguage({ ...DEFAULT_LANGUAGES, host: 'es' })).toBeNull();
		expect(stageLanguage({ ...DEFAULT_LANGUAGES, host: 'es', stage: 'ko' })).toBe('ko');
	});

	it('upgrades rooms saved before languages existed', () => {
		expect(upgradeLanguages(undefined)).toEqual(DEFAULT_LANGUAGES);
		expect(upgradeLanguages({ stage: 'fr', phones: 'stage' })).toEqual({ host: null, stage: 'fr' });
	});
});

describe('language settings in the room', () => {
	const ctx = { now: 0, newId: () => 'x' };
	it('lets the host screen change them and nobody else', () => {
		const result = applyMessage(emptyRoom('ABCD'), { type: 'languages', languages: { stage: 'ja' } }, 'admin', ctx);
		expect(result.kind === 'state' && result.state.languages).toEqual({ host: null, stage: 'ja' });
		expect(applyMessage(emptyRoom('ABCD'), { type: 'languages', languages: { stage: 'ja' } }, 'guest', ctx).kind).toBe('error');
	});

	it('comes through the protocol only when well formed', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'languages', languages: { host: 'en' } }))).toEqual({ type: 'languages', languages: { host: 'en' } });
		expect(parseClientMessage(JSON.stringify({ type: 'languages', languages: { host: 'English' } }))).toBeNull();
	});

	it('starts with defaults in a new room and an old saved room', () => {
		expect(emptyRoom('ABCD').languages).toEqual(DEFAULT_LANGUAGES);
		const { languages: _languages, ...old } = emptyRoom('ABCD');
		expect(upgradeRoom(old).languages).toEqual(DEFAULT_LANGUAGES);
	});
});

describe('the language of a page the relay makes', () => {
	const have = ['en', 'es'];

	it('is the one picked on the device, else the first of its own languages Songbird has', () => {
		expect(requestLanguage('es', 'en-US,en;q=0.9', have)).toBe('es');
		expect(requestLanguage(null, 'es-MX,es;q=0.9,en;q=0.8', have)).toBe('es');
		expect(requestLanguage(null, 'fr-FR,fr;q=0.9,es;q=0.8,en;q=0.7', have)).toBe('es');
		expect(requestLanguage('ko', 'es', have)).toBe('es');
	});

	it('follows the weights, not the order, and leaves out a language with weight 0', () => {
		expect(requestLanguage(null, 'en;q=0.5, es;q=0.9', have)).toBe('es');
		expect(requestLanguage(null, 'es;q=0, en;q=0.1', have)).toBe('en');
	});

	it('is English when nothing fits', () => {
		for (const accept of [null, '', '*', 'ko-KR', ';;q=,=']) expect(requestLanguage(null, accept, have), String(accept)).toBe('en');
	});
});

describe('the tag numbers and dates are written for', () => {
	it('is the language as the device\'s region writes it', () => {
		expect(regionalTag('es', ['es-MX', 'es', 'en'])).toBe('es-MX');
		expect(regionalTag('es', ['en-US', 'es-ES'])).toBe('es-ES');
		expect(regionalTag('es', ['en-US', 'en'])).toBe('es-US');
		expect(new Intl.NumberFormat(regionalTag('es', ['en-US']), { style: 'currency', currency: 'USD' }).format(0.3)).toBe('$0.30');
	});

	it('is the language alone when the device names no region', () => {
		expect(regionalTag('es', ['es', 'en'])).toBe('es');
		expect(regionalTag('es', [])).toBe('es');
		expect(regionalTag('es', ['not a tag'])).toBe('es');
	});
});

describe('the pick told to the relay', () => {
	it('is a cookie for every page, cleared by "Device default"', () => {
		expect(languageCookie('es')).toBe('songbird_language=es; Path=/; SameSite=Lax; Max-Age=34560000');
		expect(languageCookie(null)).toBe('songbird_language=; Path=/; SameSite=Lax; Max-Age=0');
	});
});

describe('a language\'s own name', () => {
	it('starts with a capital, as it starts a line', () => {
		expect(nativeName('en')).toBe('English');
		expect(nativeName('es')).toBe('Español');
	});
});
