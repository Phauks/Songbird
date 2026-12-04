import { describe, expect, it } from 'vitest';
import { makeTestClip } from './test-clip.ts';

describe('test clip', () => {
	it('is stereo, the length asked, loud enough and never clipped', () => {
		const clip = makeTestClip(2, 8000);
		expect(clip.samples.length).toBe(2 * 2 * 8000);
		let peak = 0;
		for (const s of clip.samples) peak = Math.max(peak, Math.abs(s));
		expect(peak).toBeGreaterThan(0.3);
		expect(peak).toBeLessThanOrEqual(1);
	});

	it('is the same every time', () => {
		expect(makeTestClip(0.5, 8000).samples).toEqual(makeTestClip(0.5, 8000).samples);
	});
});
