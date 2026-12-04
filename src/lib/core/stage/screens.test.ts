import { describe, expect, it } from 'vitest';
import { suggestTv, windowOn, type ScreenInfo } from './screens.ts';

const screen = (over: Partial<ScreenInfo>): ScreenInfo => ({ label: '', left: 0, top: 0, width: 1920, height: 1080, isInternal: false, current: false, ...over });

describe('suggestTv', () => {
	it('finds nothing with only the screen the host page is on', () => {
		expect(suggestTv([screen({ current: true })])).toBe(-1);
		expect(suggestTv([])).toBe(-1);
	});

	it('never suggests the screen the host page is on', () => {
		expect(suggestTv([screen({ current: true, width: 3840, height: 2160 }), screen({})])).toBe(1);
	});

	it('prefers the largest other screen', () => {
		expect(suggestTv([screen({ current: true }), screen({ width: 1280, height: 720 }), screen({ width: 3840, height: 2160 })])).toBe(2);
	});

	it('prefers a screen that is not built in, even when it is smaller', () => {
		expect(suggestTv([screen({ current: true }), screen({ isInternal: true, width: 2560, height: 1600 }), screen({ width: 1920, height: 1080 })])).toBe(2);
	});
});

describe('windowOn', () => {
	it('covers the whole screen', () => {
		expect(windowOn({ left: 1920, top: 0, width: 3840, height: 2160 })).toBe('popup,left=1920,top=0,width=3840,height=2160');
	});
});
