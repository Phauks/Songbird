import { describe, expect, it } from 'vitest';
import { applyGainCall, GainLine, StretchTimeline } from './stretch-timeline.ts';

describe('StretchTimeline', () => {
	it('reads the song from where a change says, at its tempo', () => {
		const line = new StretchTimeline();
		line.set([{ output: 10, input: 30, rate: 1.5, semitones: 2, active: true }], 9);
		expect(line.at(9.5).active).toBe(false);
		expect(line.inputAt(12)).toBeCloseTo(33);
		expect(line.at(12).semitones).toBe(2);
	});

	it('keeps a whole list of changes, not only the next one', () => {
		const line = new StretchTimeline();
		line.set(
			[
				{ output: 10, input: 30, rate: 1, active: true },
				{ output: 20, input: 60 },
				{ output: 25, active: false }
			],
			9
		);
		expect(line.inputAt(15)).toBeCloseTo(35);
		expect(line.inputAt(22)).toBeCloseTo(62);
		expect(line.at(26).active).toBe(false);
	});

	it('drops the changes still to come when new ones are set, and keeps the one playing', () => {
		const line = new StretchTimeline();
		line.set([{ output: 10, input: 30, active: true }, { output: 20, input: 60 }], 9);
		line.set([{ output: 15.2, semitones: 3 }], 15);
		expect(line.inputAt(15.1)).toBeCloseTo(35.1);
		// Carries on from where the song had got to, now with the new key.
		expect(line.at(16).semitones).toBe(3);
		expect(line.inputAt(21)).toBeCloseTo(41);
	});

	it('stops now when a change has no time', () => {
		const line = new StretchTimeline();
		line.set([{ output: 10, input: 30, active: true }], 9);
		line.set([{ active: false }], 12);
		expect(line.at(12).active).toBe(false);
		expect(line.at(12).input).toBeCloseTo(32);
	});
});

describe('GainLine', () => {
	it('holds, ramps and cancels like an AudioParam', () => {
		const g = new GainLine();
		expect(g.valueAt(0)).toBe(1);
		g.setValueAtTime(1, 10);
		g.linearRampToValueAtTime(0, 11);
		expect(g.valueAt(10.5)).toBeCloseTo(0.5);
		expect(g.valueAt(12)).toBe(0);
		g.cancelScheduledValues(10.9);
		g.setValueAtTime(1, 10.9);
		expect(g.valueAt(12)).toBe(1);
	});

	it('takes calls as they are sent, and forgets what is past', () => {
		const g = new GainLine(0);
		applyGainCall(g, { op: 'set', value: 0, time: 1 });
		applyGainCall(g, { op: 'ramp', value: 1, time: 2 });
		applyGainCall(g, { op: 'set', value: 1, time: 5 });
		g.forget(1.5);
		expect(g.valueAt(1.5)).toBeCloseTo(0.5);
		g.forget(3);
		expect(g.valueAt(4)).toBe(1);
		expect(g.size).toBe(2);
	});
});
