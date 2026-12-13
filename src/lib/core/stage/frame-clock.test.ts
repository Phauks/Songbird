import { describe, expect, it } from 'vitest';
import { CLOCK_JUMP_MS, DELAY_JUMP, DELAY_SLEW, FrameClock, steadyDelay } from './frame-clock.ts';

describe('FrameClock', () => {
	it('moves by whole frames however late each callback runs', () => {
		const clock = new FrameClock();
		const wall = 1_700_000_000_000;
		const late = [0.5, 9, 2, 16, 4, 12, 1, 15];
		const out = late.map((l, i) => {
			const frameTime = 1000 + i * (1000 / 60);
			const perfNow = frameTime + l;
			// Date.now() is whole ms; the two clocks are a fixed gap apart.
			return clock.frame(frameTime, perfNow, Math.floor(wall + perfNow));
		});
		const steps = out.slice(1).map((t, i) => t - out[i]);
		for (const step of steps) expect(Math.abs(step - 1000 / 60)).toBeLessThan(0.05);
	});

	it('draws each frame one refresh after it began', () => {
		const clock = new FrameClock();
		let t = 0;
		for (let i = 0; i < 10; i++) t = clock.frame(i * 8, i * 8 + 1, 5000 + i * 8 + 1);
		expect(clock.refresh).toBe(8);
		expect(t).toBeCloseTo(72 + 5000 + 8, 0);
	});

	it('leaves stalls and throttled frames out of the refresh interval', () => {
		const clock = new FrameClock();
		for (const at of [0, 16, 32, 132, 148, 1148]) clock.frame(at, at, at);
		expect(clock.refresh).toBe(16);
	});

	it('takes a wall clock that was set at once', () => {
		const clock = new FrameClock();
		clock.frame(0, 0, 1000);
		const moved = clock.frame(16, 16, 1016 + CLOCK_JUMP_MS + 1000);
		expect(moved).toBeGreaterThan(2000);
	});
});

describe('steadyDelay', () => {
	it('starts from the first reading', () => {
		expect(steadyDelay(null, 0.12, 0.016)).toBe(0.12);
	});

	it('moves toward a wobbling reading by at most the slew', () => {
		const step = steadyDelay(0.1, 0.13, 0.5);
		expect(step).toBeCloseTo(0.1 + DELAY_SLEW * 0.5);
	});

	it('takes a large change at once', () => {
		expect(steadyDelay(0.1, 0.1 + DELAY_JUMP + 0.01, 0.016)).toBeCloseTo(0.16);
	});
});
