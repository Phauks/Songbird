import { describe, expect, it } from 'vitest';
import { envelopeAt, masterMeter, meterLevels, missingParts, songParts } from './meters.ts';
import { DEFAULT_MIX } from '../room/queue.ts';
import { parseEnvelopes, parseRawEnvelopes } from '../stage/look.ts';

describe('song parts', () => {
	it('reads the parts a song has from its stem names', () => {
		const parts = songParts({ vocals: 'a', drums: 'b', bass: 'c', other: 'd', instrumental: 'e' });
		expect([...parts!]).toEqual(['vocals', 'drums', 'bass', 'other']);
		expect(missingParts(['vocals', 'backing', 'drums', 'bass', 'guitar', 'piano', 'other'], parts)).toEqual(['backing', 'guitar', 'piano']);
	});

	it('shows nothing as missing while the stems are not known', () => {
		expect(songParts(undefined)).toBeNull();
		expect(songParts({})).toBeNull();
		expect(missingParts(['vocals', 'drums'], null)).toEqual([]);
	});
});

describe('part meters', () => {
	const envelopes = parseRawEnvelopes({ version: 1, fps: 10, stems: { vocals: [0, 255], drums: [255, 255], guitar: [51, 51] } })!;

	it('reads an envelope between frames and 0 outside it', () => {
		expect(envelopeAt([0, 255], 10, 0.05)).toBeCloseTo(0.5);
		expect(envelopeAt([0, 255], 10, -1)).toBe(0);
		expect(envelopeAt([0, 255], 10, 5)).toBe(0);
	});

	it('meters each part after its fader, a muted part at 0', () => {
		const mix = { ...DEFAULT_MIX, vocals: 100, drums: 50, guitar: 100, muted: ['guitar'] };
		expect(meterLevels(envelopes, 0.1, mix, true)).toEqual({ vocals: 100, drums: 50, guitar: 0 });
	});

	it('reads 0 while paused and nothing without envelopes', () => {
		expect(meterLevels(envelopes, 0.1, DEFAULT_MIX, false).vocals).toBe(0);
		expect(meterLevels(null, 0.1, DEFAULT_MIX, true)).toEqual({});
	});

	it('meters Master as the loudest part after its own fader', () => {
		expect(masterMeter({ vocals: 80, drums: 40 }, { master: 100, muted: [] })).toBe(80);
		expect(masterMeter({ vocals: 80, drums: 40 }, { master: 50, muted: [] })).toBe(40);
		expect(masterMeter({ vocals: 120 }, { master: 150, muted: [] })).toBe(150);
		expect(masterMeter({ vocals: 80 }, { master: 100, muted: ['master'] })).toBe(0);
		expect(masterMeter({}, { master: 100, muted: [] })).toBeNull();
	});

	it('keeps every stem by name, while the visuals still get their four', () => {
		const file = { version: 1, fps: 30, stems: { vocals: [1], backing: [2], guitar: [3], piano: [4], other: [5], bad_name$: [9] } };
		expect(Object.keys(parseRawEnvelopes(file)!.stems)).toEqual(['vocals', 'backing', 'guitar', 'piano', 'other']);
		expect(Object.keys(parseEnvelopes(file)!.stems).sort()).toEqual(['other', 'vocals']);
	});
});
