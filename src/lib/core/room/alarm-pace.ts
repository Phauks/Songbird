/**
 * How often a room's alarm may run, so a room that goes wrong can never wake itself without end.
 *
 * Why (Cloudflare analytics, read 2026-12-17): on 2026-12-05 one room (XFFYWH) reached the end of
 * its time to live at about 08:10 UTC. Its alarm threw on every run and ran again about once a
 * second for ten hours, 59,000 runs in all, until a deploy at 18:11 UTC stopped it. Those runs
 * wrote 152.7 million storage rows, nearly all of the month's 152.9 million, which cost $103
 * above the 50 million rows Workers Paid includes
 * (https://developers.cloudflare.com/durable-objects/platform/pricing/).
 *
 * So, whatever a room's steps ask for, its next alarm is never earlier than:
 * - `ALARM_MIN_GAP_MS` after its last run. The room's shortest wanted gap is 10 s (a machine
 *   starting), so 5 s only ever slows a room that has gone wrong.
 * - After a run where a step failed: 30 s, doubling with each failed run in a row, up to an hour,
 *   or up to five minutes while a host screen is open, so the host's songs still move on. A clean
 *   run starts again from 30 s.
 * - `ALARM_RUNS_PER_HOUR` runs in one hour: after that the room waits for the hour to end. The most
 *   a working room needs is one run every 10 s while a machine starts (360 an hour), and only for
 *   minutes at a time.
 *
 * The numbers are our own choice, made to bound what a broken room can cost: at most about 30
 * failing runs a day, and at most 9,600 runs a day however the room goes wrong.
 */

export const ALARM_MIN_GAP_MS = 5_000;
export const ALARM_RETRY_FIRST_MS = 30_000;
export const ALARM_RETRY_MAX_MS = 60 * 60_000;
export const ALARM_RETRY_MAX_WATCHED_MS = 5 * 60_000;
export const ALARM_RUNS_PER_HOUR = 400;
const HOUR_MS = 60 * 60_000;

export interface AlarmPace {
	/** When the last alarm run started, server ms. */
	lastRunAt: number | null;
	/** Runs in a row where a step failed. */
	failures: number;
	/** Start of the hour that `runsThisHour` counts. */
	hourStart: number;
	runsThisHour: number;
}

export function emptyAlarmPace(): AlarmPace {
	return { lastRunAt: null, failures: 0, hourStart: 0, runsThisHour: 0 };
}

/** An alarm run starts at `now`. */
export function alarmStarted(pace: AlarmPace, now: number): AlarmPace {
	const newHour = now - pace.hourStart >= HOUR_MS || now < pace.hourStart;
	return {
		...pace,
		lastRunAt: now,
		hourStart: newHour ? now : pace.hourStart,
		runsThisHour: newHour ? 1 : pace.runsThisHour + 1
	};
}

/** The run that started last has finished; `clean` when none of its steps failed. */
export function alarmFinished(pace: AlarmPace, clean: boolean): AlarmPace {
	return { ...pace, failures: clean ? 0 : pace.failures + 1 };
}

/** The wait after `failures` failed runs in a row. */
export function retryDelay(failures: number, watched: boolean): number {
	if (failures <= 0) return 0;
	const max = watched ? ALARM_RETRY_MAX_WATCHED_MS : ALARM_RETRY_MAX_MS;
	// 2^20 is already far past the cap; the bound keeps the power finite.
	return Math.min(ALARM_RETRY_FIRST_MS * 2 ** Math.min(failures - 1, 20), max);
}

/** Whether this hour's runs are used up, so the room waits for the hour to end. */
export function hourUsedUp(pace: AlarmPace, now: number): boolean {
	return pace.runsThisHour >= ALARM_RUNS_PER_HOUR && now - pace.hourStart < HOUR_MS;
}

/**
 * When to set the room's next alarm: `wanted`, or later if the rules above say so. `watched` is
 * whether a host screen is open.
 */
export function pacedAlarmAt(pace: AlarmPace, wanted: number, now: number, watched: boolean): number {
	let at = wanted;
	if (pace.lastRunAt !== null) {
		at = Math.max(at, pace.lastRunAt + ALARM_MIN_GAP_MS, pace.lastRunAt + retryDelay(pace.failures, watched));
	}
	if (hourUsedUp(pace, now)) at = Math.max(at, pace.hourStart + HOUR_MS);
	return at;
}
