import { describe, expect, it } from 'vitest';
import { decodeWav } from '../prep/bench.ts';
import { encodeWav, fitTiming, makeTestClip } from './test-clip.ts';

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

	it('makes a WAV file the processor and our reader can open', () => {
		const clip = makeTestClip(1, 8000);
		const pcm = decodeWav(encodeWav(clip));
		expect(pcm?.rate).toBe(8000);
		expect(pcm?.channels.length).toBe(2);
		expect(pcm?.channels[0].length).toBe(8000);
		expect(pcm?.channels[1][100]).toBeCloseTo(clip.samples[201], 3);
	});
});

describe('fitTiming', () => {
	it('splits start-up from work', () => {
		// 15 s start-up, 1.3 s of work per second of audio.
		const fit = fitTiming({ clipSeconds: 8, totalSeconds: 15 + 10.4 }, { clipSeconds: 16, totalSeconds: 15 + 20.8 });
		expect(fit.startSeconds).toBeCloseTo(15);
		expect(fit.workSeconds).toBeCloseTo(20.8);
		expect(fit.clipSeconds).toBe(16);
	});

	it('never gives a negative start-up or work', () => {
		const fit = fitTiming({ clipSeconds: 8, totalSeconds: 3 }, { clipSeconds: 16, totalSeconds: 2.5 });
		expect(fit.startSeconds).toBe(3);
		expect(fit.workSeconds).toBe(0);
		expect(() => fitTiming({ clipSeconds: 8, totalSeconds: 1 }, { clipSeconds: 8, totalSeconds: 1 })).toThrow();
	});
});
