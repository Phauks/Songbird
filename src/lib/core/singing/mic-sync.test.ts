import { describe, expect, it } from 'vitest';
import { clockOffset, delayFromTaps, findBeeps, measureDelay, planBeeps, songTime } from './mic-sync.ts';

describe('clockOffset', () => {
	it('uses the quickest round trip', () => {
		// Server is 100 s ahead. The slow ping's reply was delayed one way, which would skew it.
		const r = clockOffset([
			{ sent: 10, server: 110.3, received: 10.5 },
			{ sent: 20, server: 120.02, received: 20.04 }
		]);
		expect(r?.offset).toBeCloseTo(100, 6);
		expect(r?.roundTrip).toBeCloseTo(0.04, 6);
		expect(clockOffset([])).toBeNull();
	});
});

describe('findBeeps', () => {
	const rate = 48000;

	function recording(onsets: number[], hz: number, noise: number, seconds = 3.5): Float32Array {
		const out = new Float32Array(seconds * rate);
		let seed = 7;
		for (let i = 0; i < out.length; i++) {
			seed = (seed * 1103515245 + 12345) % 2 ** 31;
			out[i] = (seed / 2 ** 31 - 0.5) * noise;
		}
		for (const at of onsets) {
			const start = Math.round(at * rate);
			for (let i = 0; i < 0.08 * rate; i++) out[start + i] += 0.2 * Math.sin((2 * Math.PI * hz * i) / rate);
		}
		return out;
	}

	it('finds each beep within 5 ms in a noisy room', () => {
		const at = [0.5, 1.1, 1.7, 2.3];
		const found = findBeeps(recording(at, 2000, 0.05), rate, 2000);
		expect(found.length).toBe(4);
		found.forEach((t, i) => expect(Math.abs(t - at[i])).toBeLessThan(0.005));
	});

	it('finds nothing when there is no beep', () => {
		expect(findBeeps(recording([], 2000, 0.05), rate, 2000)).toEqual([]);
	});

	it('ignores a loud tone at another pitch', () => {
		expect(findBeeps(recording([0.5, 1.1], 440, 0.01), rate, 2000)).toEqual([]);
	});
});

describe('measureDelay', () => {
	const plan = planBeeps(100);

	it('takes the agreeing delay', () => {
		const heard = plan.times.map((t, i) => t + 0.18 + [0, 0.004, -0.003, 0.002][i]);
		const r = measureDelay(plan, heard);
		expect(r.delay).toBeCloseTo(0.18, 2);
		expect(r.heard).toBe(4);
	});

	it('copes with one missed beep and a stray sound', () => {
		const heard = [plan.times[0] + 0.2, plan.times[1] + 0.05, plan.times[2] + 0.2, plan.times[3] + 0.21];
		const r = measureDelay(plan, heard);
		expect(r.delay).toBeCloseTo(0.203, 2);
		expect(r.heard).toBe(3);
	});

	it('fails when too few beeps were heard', () => {
		expect(measureDelay(plan, [plan.times[0] + 0.1]).reason).toBe('too-few-beeps');
		const scattered = plan.times.map((t, i) => t + [0.05, 0.15, 0.25, 0.35][i]);
		expect(measureDelay(plan, scattered).reason).toBe('beeps-disagree');
	});

	it('adds mic latency to tapped delays', () => {
		const taps = plan.times.map((t) => t + 0.12);
		expect(delayFromTaps(plan, taps).delay).toBeCloseTo(0.15, 3);
		expect(delayFromTaps(plan, taps, 0.05).delay).toBeCloseTo(0.17, 3);
	});
});

describe('songTime', () => {
	it('moves a device time onto the song', () => {
		expect(songTime(10, { clockOffset: 100, songStart: 105, delay: 0.2 })).toBeCloseTo(4.8);
	});
});
