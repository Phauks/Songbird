import { describe, expect, it } from 'vitest';
import {
	ALARM_MIN_GAP_MS,
	ALARM_RETRY_FIRST_MS,
	ALARM_RETRY_MAX_MS,
	ALARM_RETRY_MAX_WATCHED_MS,
	ALARM_RUNS_PER_HOUR,
	alarmFinished,
	alarmStarted,
	emptyAlarmPace,
	hourUsedUp,
	pacedAlarmAt,
	retryDelay,
	type AlarmPace
} from './alarm-pace.ts';

const T = 1_765_000_000_000;
const HOUR = 60 * 60_000;

/** A run at `at` that finished `clean` or not. */
function run(pace: AlarmPace, at: number, clean: boolean): AlarmPace {
	return alarmFinished(alarmStarted(pace, at), clean);
}

describe('alarm pace', () => {
	it('lets a room that never ran set any time', () => {
		expect(pacedAlarmAt(emptyAlarmPace(), T, T, false)).toBe(T);
	});

	it('keeps runs at least 5 s apart, even for a time that is already past', () => {
		const pace = run(emptyAlarmPace(), T, true);
		expect(pacedAlarmAt(pace, T - 1_000, T + 100, false)).toBe(T + ALARM_MIN_GAP_MS);
		expect(pacedAlarmAt(pace, T + 30_000, T + 100, false)).toBe(T + 30_000);
	});

	it('waits 30 s after a failed run, doubling each time, up to an hour', () => {
		expect(retryDelay(0, false)).toBe(0);
		expect(retryDelay(1, false)).toBe(ALARM_RETRY_FIRST_MS);
		expect(retryDelay(2, false)).toBe(2 * ALARM_RETRY_FIRST_MS);
		expect(retryDelay(4, false)).toBe(8 * ALARM_RETRY_FIRST_MS);
		expect(retryDelay(8, false)).toBe(ALARM_RETRY_MAX_MS);
		expect(retryDelay(10_000, false)).toBe(ALARM_RETRY_MAX_MS);
	});

	it('waits at most five minutes while a host screen is open', () => {
		expect(retryDelay(3, true)).toBe(4 * ALARM_RETRY_FIRST_MS);
		expect(retryDelay(20, true)).toBe(ALARM_RETRY_MAX_WATCHED_MS);
	});

	it('starts again from no wait after a clean run', () => {
		let pace = run(emptyAlarmPace(), T, false);
		pace = run(pace, T + 30_000, false);
		expect(pace.failures).toBe(2);
		pace = run(pace, T + 90_000, true);
		expect(pace.failures).toBe(0);
		expect(pacedAlarmAt(pace, T + 90_000, T + 90_000, false)).toBe(T + 90_000 + ALARM_MIN_GAP_MS);
	});

	it('stops a room whose run fails and asks for now at once: the 2026-12-05 loop', () => {
		// That room's alarm failed and ran again about once a second for ten hours (59,000 runs).
		let pace = emptyAlarmPace();
		let now = T;
		let runs = 0;
		while (now < T + 10 * HOUR) {
			pace = run(pace, now, false);
			runs++;
			now = Math.max(now + 1_000, pacedAlarmAt(pace, now, now, false));
		}
		expect(runs).toBeLessThan(20);
	});

	it('holds a room that runs clean but always asks for now to its runs per hour', () => {
		let pace = emptyAlarmPace();
		let now = T;
		let runs = 0;
		while (now < T + 24 * HOUR) {
			pace = run(pace, now, true);
			runs++;
			now = pacedAlarmAt(pace, now, now, false);
		}
		expect(runs).toBeLessThanOrEqual(24 * ALARM_RUNS_PER_HOUR + 1);
	});

	it('leaves a working room alone: a run every 10 s while a machine starts', () => {
		let pace = emptyAlarmPace();
		for (let i = 0; i < 360; i++) {
			const now = T + i * 10_000;
			expect(pacedAlarmAt(pace, now, now - 1, true)).toBe(now);
			pace = run(pace, now, true);
		}
		expect(hourUsedUp(pace, T + 3_599_000)).toBe(false);
	});

	it('waits for the hour to end once its runs are used up, then counts a new hour', () => {
		let pace = emptyAlarmPace();
		for (let i = 0; i < ALARM_RUNS_PER_HOUR; i++) pace = run(pace, T + i * ALARM_MIN_GAP_MS, true);
		const now = T + ALARM_RUNS_PER_HOUR * ALARM_MIN_GAP_MS;
		expect(hourUsedUp(pace, now)).toBe(true);
		expect(pacedAlarmAt(pace, now, now, true)).toBe(T + HOUR);
		pace = alarmStarted(pace, T + HOUR);
		expect(pace.runsThisHour).toBe(1);
		expect(hourUsedUp(pace, T + HOUR)).toBe(false);
	});
});
