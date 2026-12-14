import { describe, expect, it } from 'vitest';
import { EXTRA_WAIT_MS, FrameBudget, jobDue } from './frame-budget.ts';

/** A budget that has seen `count` frames `gap` ms apart, each with `work` ms of work. */
function steady(gap: number, count: number, work = 1) {
	const budget = new FrameBudget();
	let time = 1000;
	for (let i = 0; i < count; i++) budget.frame((time += gap), work);
	return { budget, time };
}

describe('frame budget', () => {
	it('is on time while frames come one refresh apart with little work', () => {
		const { budget, time } = steady(1000 / 60, 30);
		expect(budget.frame(time + 1000 / 60, 2)).toEqual({ gap: expect.closeTo(16.67, 1), behind: false });
	});

	it('is behind after a dropped frame', () => {
		const { budget, time } = steady(1000 / 60, 30);
		expect(budget.frame(time + 2000 / 60, 2).behind).toBe(true);
	});

	it('is behind when the last frame left too little time for drawing', () => {
		const { budget, time } = steady(1000 / 60, 30);
		expect(budget.frame(time + 1000 / 60, 12).behind).toBe(true);
	});

	it('measures the refresh of a 120 Hz screen', () => {
		const { budget, time } = steady(1000 / 120, 30);
		expect(budget.refresh).toBeCloseTo(8.33, 1);
		expect(budget.frame(time + 1000 / 60, 1).behind).toBe(true);
	});
});

describe('jobs each frame', () => {
	const refresh = 1000 / 60;
	it('runs a job the first time', () => {
		expect(jobDue({ extra: true, every: 100, last: null }, 0, true, refresh)).toBe(true);
	});

	it('runs a job with a wait every sixth frame at 60 Hz', () => {
		const runs: number[] = [];
		const job = { extra: false, every: 100, last: null as number | null };
		for (let i = 0; i < 30; i++) {
			const time = i * refresh;
			if (jobDue(job, time, false, refresh)) {
				runs.push(i);
				job.last = time;
			}
		}
		expect(runs).toEqual([0, 6, 12, 18, 24]);
	});

	it('holds extra work while behind, but never past the longest wait', () => {
		const job = { extra: true, every: 0, last: 0 };
		expect(jobDue(job, refresh, true, refresh)).toBe(false);
		expect(jobDue(job, EXTRA_WAIT_MS, true, refresh)).toBe(true);
		expect(jobDue(job, refresh, false, refresh)).toBe(true);
	});

	it('never holds work that keeps the song in step', () => {
		expect(jobDue({ extra: false, every: 0, last: 0 }, refresh, true, refresh)).toBe(true);
	});
});
