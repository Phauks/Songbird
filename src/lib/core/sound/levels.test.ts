import { describe, expect, it } from 'vitest';
import { FULL_LEVEL, MAX_LEVEL, isFaderLevel, levelGain } from './levels.ts';
import { SONG_PRESET_LEVELS, STEMS, matchingSongPreset, parseSavedSongPresets } from './mixer.ts';
import { DEFAULT_MIX } from '../room/queue.ts';
import { parseClientMessage } from '../room/protocol.ts';

describe('fader levels', () => {
	it('go to 150, with 100 playing a part as recorded', () => {
		expect(MAX_LEVEL).toBe(150);
		expect(levelGain(FULL_LEVEL)).toBe(1);
		expect(levelGain(0)).toBe(0);
		expect(levelGain(150)).toBe(1.5);
		expect(levelGain(400)).toBe(1.5);
		expect(levelGain(-5)).toBe(0);
		expect(levelGain(Number.NaN)).toBe(0);
	});

	it('are whole numbers from 0 to 150', () => {
		expect(isFaderLevel(150)).toBe(true);
		expect(isFaderLevel(0)).toBe(true);
		expect(isFaderLevel(151)).toBe(false);
		expect(isFaderLevel(12.5)).toBe(false);
		expect(isFaderLevel('90')).toBe(false);
	});

	it('start the room at Standard, with the instruments at 100', () => {
		expect(matchingSongPreset(DEFAULT_MIX)).toBe('standard');
		for (const part of ['drums', 'bass', 'guitar', 'piano', 'other'] as const) expect(DEFAULT_MIX[part]).toBe(FULL_LEVEL);
		expect(STEMS.every((part) => SONG_PRESET_LEVELS.fullSong[part] === FULL_LEVEL)).toBe(true);
	});

	it('let the host send song parts up to 150, but mics only to 100', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { drums: 150 } }))).toEqual({ type: 'mix', mix: { drums: 150 } });
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { drums: 151 } }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { mic1: 100 } }))).toEqual({ type: 'mix', mix: { mic1: 100 } });
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { mic1: 120 } }))).toBeNull();
	});

	it('keep saved song presets that lift a part past 100', () => {
		const levels = { ...SONG_PRESET_LEVELS.standard, drums: 140 };
		expect(parseSavedSongPresets([{ name: 'Loud drums', levels }])).toEqual([{ name: 'Loud drums', levels }]);
		expect(parseSavedSongPresets([{ name: 'Too loud', levels: { ...levels, bass: 160 } }])).toEqual([]);
	});
});
