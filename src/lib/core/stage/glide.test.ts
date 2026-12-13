import { describe, expect, it } from 'vitest';
import { glideEase, glideStep } from './glide.ts';

describe('lyric glide', () => {
	it('starts and ends gently', () => {
		expect(glideEase(0)).toBe(0);
		expect(glideEase(1)).toBe(1);
		// The first frame at 60 Hz moves the line well under a tenth of the way (the old curve moved it 0.107).
		expect(glideEase(16.7 / 600)).toBeLessThan(0.01);
		// Half way in time is past half way in distance, and the last frames barely move.
		expect(glideEase(0.5)).toBeGreaterThan(0.5);
		expect(1 - glideEase(1 - 16.7 / 600)).toBeLessThan(0.01);
	});

	it('moves the lines leaving and coming in as far as the furthest line that stays', () => {
		expect(glideStep([-40, 72.5, -10], 24)).toBe(72.5);
		expect(glideStep([], 24)).toBe(24);
		expect(glideStep([0.2], 24)).toBe(24);
	});
});
