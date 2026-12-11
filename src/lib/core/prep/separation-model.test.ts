import { describe, expect, it } from 'vitest';
import { DEFAULT_SONG_PARTS_SETTINGS, isSeparationModel, parseSongPartsSettings, SEPARATION_MODELS, upgradeSongPartsSettings } from './separation-model.ts';

describe('separation model setting', () => {
	it('defaults to BS-RoFormer SW, with HT-Demucs as the other choice', () => {
		expect(DEFAULT_SONG_PARTS_SETTINGS.model).toBe('bs-roformer-sw');
		expect(SEPARATION_MODELS).toEqual(['bs-roformer-sw', 'htdemucs6']);
	});

	it('knows only the two models', () => {
		for (const model of SEPARATION_MODELS) expect(isSeparationModel(model)).toBe(true);
		expect(isSeparationModel('htdemucs')).toBe(false);
		expect(isSeparationModel('karaoke')).toBe(false);
		expect(isSeparationModel(1)).toBe(false);
	});

	it('keeps only a valid change', () => {
		expect(parseSongPartsSettings({ model: 'htdemucs6' })).toEqual({ model: 'htdemucs6' });
		expect(parseSongPartsSettings({ model: 'mega-53', extra: 1 })).toBeNull();
		expect(parseSongPartsSettings(null)).toBeNull();
		expect(parseSongPartsSettings('htdemucs6')).toBeNull();
	});

	it('puts missing or unknown saved values back to the default', () => {
		expect(upgradeSongPartsSettings(undefined)).toEqual({ model: 'bs-roformer-sw' });
		expect(upgradeSongPartsSettings({ model: 'gone' })).toEqual({ model: 'bs-roformer-sw' });
		expect(upgradeSongPartsSettings({ model: 'htdemucs6' })).toEqual({ model: 'htdemucs6' });
	});
});
