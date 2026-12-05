import { describe, expect, it } from 'vitest';
import {
	MAX_SAVED_PRESETS,
	SONG_PRESET_LEVELS,
	heardLevel,
	matchesMicPreset,
	matchingMicPreset,
	matchingSongPreset,
	muteChange,
	parseMuted,
	parseSavedMicPresets,
	parseSavedSongPresets,
	withSavedPreset,
	withoutPreset
} from './mixer.ts';
import { DEFAULT_MIC_FX, DEFAULT_MIC_MONITOR, fineTuneChange, monitorPlan, PRESET_FX } from './mic-fx.ts';
import { DEFAULT_MICS, DEFAULT_MIX, emptyRoom } from '../room/queue.ts';
import { parseClientMessage } from '../room/protocol.ts';
import { applyMessage } from '../room/room.ts';

describe('muting', () => {
	it('mutes and brings a channel back at the level its fader still shows', () => {
		const muted = { ...DEFAULT_MIX, ...muteChange(DEFAULT_MIX, 'drums') };
		expect(muted.muted).toEqual(['drums']);
		expect(heardLevel(muted, 'drums', muted.drums)).toBe(0);
		expect(muted.drums).toBe(85);
		const back = { ...muted, ...muteChange(muted, 'drums') };
		expect(back.muted).toEqual([]);
		expect(heardLevel(back, 'drums', back.drums)).toBe(85);
	});

	it('a muted mic is silent in the monitor plan but keeps its level', () => {
		const mix = { ...DEFAULT_MIX, muted: ['mic1'] };
		const plan = monitorPlan(DEFAULT_MICS, mix, { ...DEFAULT_MIC_MONITOR, on: true });
		expect(plan.mics.find((mic) => mic.id === 'mic1')?.fx.volume).toBe(0);
		expect(mix.mic1).toBe(70);
	});

	it('takes a muted list in a mix message and drops a bad one', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { muted: ['vocals', 'mic1', 'vocals'] } }))).toEqual({
			type: 'mix',
			mix: { muted: ['vocals', 'mic1'] }
		});
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { muted: 'vocals' } }))).toBeNull();
		expect(parseMuted([1])).toBeNull();
	});

	it('the room keeps the muted list', () => {
		const result = applyMessage(emptyRoom('ABCD'), { type: 'mix', mix: { muted: ['bass'] } }, 'admin', { now: 0, newId: () => 'x' });
		expect(result.kind === 'state' && result.state.mix.muted).toEqual(['bass']);
	});
});

describe('song presets', () => {
	it('Standard is the starting mix', () => {
		expect(matchingSongPreset(DEFAULT_MIX)).toBe('standard');
		expect(matchingSongPreset({ ...DEFAULT_MIX, vocals: 0, backing: 0 })).toBe('noVocals');
		expect(matchingSongPreset({ ...DEFAULT_MIX, vocals: 0 })).toBeNull();
		expect(matchingSongPreset({ ...SONG_PRESET_LEVELS.fullSong })).toBe('fullSong');
		expect(matchingSongPreset({ ...DEFAULT_MIX, drums: 40 })).toBeNull();
	});

	it('saving under a name already used replaces that preset, ignoring case', () => {
		const levels = { vocals: 15, drums: 40, bass: 85, other: 90 };
		const one = withSavedPreset([], { name: '  Quiet   drums ', levels })!;
		expect(one).toEqual([{ name: 'Quiet drums', levels }]);
		const two = withSavedPreset(one, { name: 'quiet DRUMS', levels: { ...levels, drums: 30 } })!;
		expect(two).toHaveLength(1);
		expect(two[0].levels.drums).toBe(30);
		expect(withSavedPreset(two, { name: '   ', levels })).toBeNull();
		expect(withoutPreset(two, 'Quiet Drums')).toEqual([]);
	});

	it('keeps at most the limit, dropping the oldest', () => {
		let list = parseSavedSongPresets([]);
		for (let i = 0; i <= MAX_SAVED_PRESETS; i++) list = withSavedPreset(list, { name: `Mix ${i}`, levels: SONG_PRESET_LEVELS.standard })!;
		expect(list).toHaveLength(MAX_SAVED_PRESETS);
		expect(list[0].name).toBe('Mix 1');
	});

	it('reads saved presets, dropping malformed ones', () => {
		expect(
			parseSavedSongPresets([
				{ name: 'Good', levels: { vocals: 1, backing: 7, drums: 2, bass: 3, guitar: 5, piano: 6, other: 4 } },
				{ name: 'Too loud', levels: { vocals: 101, backing: 7, drums: 2, bass: 3, guitar: 5, piano: 6, other: 4 } },
				{ name: 'Four parts', levels: { vocals: 1, drums: 2, bass: 3, other: 4 } },
				{ name: 'Six parts', levels: { vocals: 1, drums: 2, bass: 3, guitar: 5, piano: 6, other: 4 } },
				{ name: '', levels: SONG_PRESET_LEVELS.standard },
				'nonsense'
			])
		).toEqual([{ name: 'Good', levels: { vocals: 1, backing: 7, drums: 2, bass: 3, guitar: 5, piano: 6, other: 4 } }]);
		expect(parseSavedSongPresets(null)).toEqual([]);
	});
});

describe('mic presets', () => {
	it('a built-in preset stays picked until a fader changes the effects', () => {
		expect(matchingMicPreset(DEFAULT_MIC_FX)).toBe('room');
		const moved = { ...DEFAULT_MIC_FX, ...fineTuneChange(DEFAULT_MIC_FX, { reverb: 60 }) };
		expect(matchingMicPreset(moved)).toBeNull();
		const back = { ...moved, ...fineTuneChange(moved, { ...PRESET_FX.hall }) };
		expect(matchingMicPreset(back)).toBe('hall');
	});

	it('a saved preset matches only its own level and effects', () => {
		const [preset] = parseSavedMicPresets([{ name: 'Dee', level: 65, fx: { ...PRESET_FX.hall, compressor: 'light', lowCut: true, presence: false } }]);
		const fx = { ...DEFAULT_MIC_FX, ...PRESET_FX.hall, preset: 'hall' as const };
		expect(matchesMicPreset(preset, fx, 65)).toBe(true);
		expect(matchesMicPreset(preset, fx, 70)).toBe(false);
		expect(matchesMicPreset(preset, { ...fx, presence: true }, 65)).toBe(false);
	});

	it('drops saved mic presets with unknown values', () => {
		expect(parseSavedMicPresets([{ name: 'Odd', level: 50, fx: { ...PRESET_FX.room, space: 'cave', compressor: 'off', lowCut: true, presence: true } }])).toEqual([]);
	});
});
