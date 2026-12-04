import { describe, expect, it } from 'vitest';
import { parseClientMessage } from '../room/protocol.ts';
import { emptyRoom, upgradeRoom } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { DEFAULT_LANGUAGES, isLanguageTag, parseLanguageSettings, phoneStartLanguage, stageLanguage, upgradeLanguages } from './languages.ts';

describe('language settings', () => {
	it('accepts language tags and refuses anything else', () => {
		for (const tag of ['en', 'pt-BR', 'zh-Hans', 'es-419', 'fil']) expect(isLanguageTag(tag), tag).toBe(true);
		for (const tag of ['', 'EN', 'english', 'en_US', 'en-', '<script>', 7, null]) expect(isLanguageTag(tag), String(tag)).toBe(false);
	});

	it('parses a change from the host screen', () => {
		expect(parseLanguageSettings({ stage: 'ja' })).toEqual({ stage: 'ja' });
		expect(parseLanguageSettings({ stage: null, phones: 'stage' })).toEqual({ stage: null, phones: 'stage' });
		expect(parseLanguageSettings({ host: 'xx_YY' })).toBeNull();
		expect(parseLanguageSettings({ phones: 'tv' })).toBeNull();
		expect(parseLanguageSettings({})).toBeNull();
	});

	it('gives the TV the host screen language unless the host picks one', () => {
		expect(stageLanguage(DEFAULT_LANGUAGES)).toBeNull();
		expect(stageLanguage({ ...DEFAULT_LANGUAGES, host: 'es' })).toBe('es');
		expect(stageLanguage({ ...DEFAULT_LANGUAGES, host: 'es', stage: 'ko' })).toBe('ko');
	});

	it('starts phones in their own language unless the host says the TV language', () => {
		const settings = { host: 'es', stage: null, phones: 'own' as const };
		expect(phoneStartLanguage(settings)).toBeNull();
		expect(phoneStartLanguage({ ...settings, phones: 'stage' })).toBe('es');
	});

	it('upgrades rooms saved before languages existed', () => {
		expect(upgradeLanguages(undefined)).toEqual(DEFAULT_LANGUAGES);
		expect(upgradeLanguages({ stage: 'fr', phones: 'stage' })).toEqual({ host: null, stage: 'fr', phones: 'stage' });
	});
});

describe('language settings in the room', () => {
	const ctx = { now: 0, newId: () => 'x' };
	it('lets the host screen change them and nobody else', () => {
		const result = applyMessage(emptyRoom('ABCD'), { type: 'languages', languages: { stage: 'ja', phones: 'stage' } }, 'admin', ctx);
		expect(result.kind === 'state' && result.state.languages).toEqual({ host: null, stage: 'ja', phones: 'stage' });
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
