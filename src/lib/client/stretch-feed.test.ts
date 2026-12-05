import { describe, expect, it } from 'vitest';
import type { StretchChange } from 'signalsmith-stretch';
import { SETTLE, StretchFeed, type FeedClock } from './stretch-feed.ts';

/**
 * The list of timed changes inside signalsmith-stretch 1.3.2's worklet, as its `schedule` and
 * `process` keep it (SignalsmithStretch.mjs, written again here in TypeScript): a new change drops
 * every change timed at or after `outputTime` (the time the message arrives, unless the change
 * names one), is added, and then every change before the newest one that is due is dropped.
 * `playing(t)` is the change heard at audio time t.
 */
function worklet() {
	const map: StretchChange[] = [{ active: false, output: 0 }];
	let now = 0.1;
	return {
		at(t: number) {
			now = t;
			while (map.length > 1 && map[1].output! <= now) map.shift();
		},
		schedule(change: StretchChange) {
			const outputTime = 'outputTime' in change ? change.outputTime! : now;
			while (map.length && map[map.length - 1].output! >= outputTime) map.pop();
			map.push({ ...change, output: change.output ?? outputTime });
			while (map.length > 1 && map[1].output! <= outputTime) map.shift();
		},
		playing(t: number) {
			this.at(t);
			return map[0];
		}
	};
}

/** A clock whose timers run when `tick` moves it on. */
function fakeClock() {
	let now = 0.1;
	let timers: { at: number; run: () => void }[] = [];
	const clock: FeedClock = {
		now: () => now,
		after(seconds, run) {
			const timer = { at: now + seconds, run };
			timers.push(timer);
			return () => (timers = timers.filter((t) => t !== timer));
		}
	};
	const tick = (t: number, step: (t: number) => void = () => {}) => {
		for (let x = now; x <= t + 1e-9; x += 0.01) {
			now = x;
			step(x);
			for (let due = timers.find((d) => d.at <= x); due; due = timers.find((d) => d.at <= x)) {
				timers = timers.filter((d) => d !== due);
				due.run();
			}
		}
	};
	return { clock, tick };
}

// A song with a skipped break: play from 10 s at 1 s, jump to 40 s at 5 s, stop at 9 s.
const PLAN: StretchChange[] = [
	{ output: 1, input: 10, rate: 1.2, active: true },
	{ output: 5, input: 40, rate: 1.2, active: true },
	{ output: 9, active: false }
];

describe('StretchFeed', () => {
	it('keeps every piece of a trimmed song in the worklet, each heard at its own time', () => {
		const w = worklet();
		const { clock, tick } = fakeClock();
		const feed = new StretchFeed((change) => w.schedule(change), clock);
		feed.set(PLAN);
		const heard: Record<number, unknown> = {};
		tick(10, (t) => {
			w.at(t);
			for (const probe of [0.5, 2, 6, 9.5]) if (Math.abs(t - probe) < 0.005) heard[probe] = w.playing(t).input ?? 'off';
		});
		expect(heard).toEqual({ 0.5: 'off', 2: 10, 6: 40, 9.5: 'off' });
	});

	it('sends the next change only once the one before it plays', () => {
		const sent: StretchChange[] = [];
		const { clock, tick } = fakeClock();
		const feed = new StretchFeed((change) => sent.push(change), clock);
		feed.set(PLAN);
		expect(sent).toHaveLength(1);
		tick(1 + SETTLE / 2);
		expect(sent).toHaveLength(1);
		tick(1 + SETTLE + 0.01);
		expect(sent).toHaveLength(2);
		expect(feed.waiting).toHaveLength(1);
	});

	it('forgets what was waiting when given new changes', () => {
		const sent: StretchChange[] = [];
		const { clock, tick } = fakeClock();
		const feed = new StretchFeed((change) => sent.push(change), clock);
		feed.set(PLAN);
		feed.set([{ active: false }]);
		tick(20);
		expect(sent).toEqual([PLAN[0], { active: false }]);
	});

	it('shows why: sent all at once with their own outputTime, the stop silences the song at once', () => {
		const w = worklet();
		w.at(0.8);
		for (const change of PLAN) w.schedule({ ...change, outputTime: change.output });
		expect(w.playing(2).active).toBe(false);
	});
});
