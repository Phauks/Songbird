import { describe, expect, it } from 'vitest';
import { FLOW_PARTS, FLOW_STEPS, flowState, vocalsSplitAfter } from './flow.ts';
import { DEFAULT_PREP_SETTINGS } from './prep.ts';

const step = (id: string) => FLOW_STEPS.find((item) => item.id === id)!;

describe('audio processing plumbing', () => {
	it('has a switch for every prep setting but vocal removal, and loudness always runs', () => {
		const switched = FLOW_STEPS.map((item) => item.setting).filter(Boolean);
		expect(switched.sort()).toEqual(Object.keys(DEFAULT_PREP_SETTINGS).filter((key) => key !== 'separation').sort());
		expect(flowState(step('loudness'), { ...DEFAULT_PREP_SETTINGS, separation: false })).toBe('fixed');
	});

	it('taps the vocals for the voice steps and every part for the rest', () => {
		expect(step('lyrics').taps).toEqual(['vocals']);
		expect(step('beats').taps).toEqual(FLOW_PARTS);
	});

	it('draws a step on, off, or blocked when the vocals are not removed', () => {
		expect(flowState(step('melody'), DEFAULT_PREP_SETTINGS)).toBe(DEFAULT_PREP_SETTINGS.melody ? 'on' : 'off');
		expect(flowState(step('melody'), { ...DEFAULT_PREP_SETTINGS, melody: false })).toBe('off');
		expect(flowState(step('melody'), { ...DEFAULT_PREP_SETTINGS, separation: false })).toBe('blocked');
	});

	it('splits the vocals pipe from the backing step down, only while that is on', () => {
		const on = { ...DEFAULT_PREP_SETTINGS, separation: true, backing: true };
		expect(vocalsSplitAfter('backing', on)).toBe(true);
		expect(vocalsSplitAfter('lyrics', on)).toBe(true);
		expect(vocalsSplitAfter('lyrics', { ...on, backing: false })).toBe(false);
		expect(vocalsSplitAfter('lyrics', { ...on, separation: false })).toBe(false);
	});
});
