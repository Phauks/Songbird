import { describe, expect, it } from 'vitest';
import { droppedPerSecond, frameReport, type TraceEvent } from './frame-report.ts';

const frame = (ts: number, state: string, sequence: number, source = 1): TraceEvent => ({
	name: 'PipelineReporter',
	ph: 'b',
	ts,
	args: { frame_reporter: { state, frame_sequence: sequence, frame_source: source } }
});

describe('frame report', () => {
	it('counts frames inside and outside the glides', () => {
		const events: TraceEvent[] = [
			{ name: 'glide', cat: 'blink.user_timing', ts: 1_000_000 },
			frame(0, 'STATE_PRESENTED_ALL', 1),
			frame(1_100_000, 'STATE_DROPPED', 2),
			frame(1_200_000, 'STATE_PRESENTED_PARTIAL', 3),
			frame(1_300_000, 'STATE_PRESENTED_ALL', 4),
			frame(1_300_000, 'STATE_PRESENTED_ALL', 4),
			frame(2_000_000, 'STATE_DROPPED', 5),
			frame(3_000_000, 'STATE_NO_UPDATE_DESIRED', 6)
		];
		const report = frameReport(events, 600);
		expect(report.glides).toBe(1);
		expect(report.glide).toEqual({ seconds: 0.6, shown: 1, late: 1, dropped: 1 });
		expect(report.other).toEqual({ seconds: 2.4, shown: 1, late: 0, dropped: 1 });
		expect(droppedPerSecond(report.glide)).toBeCloseTo(1 / 0.6);
	});

	it('reports nothing for a trace with no frames', () => {
		const report = frameReport([], 600);
		expect(droppedPerSecond(report.other)).toBe(0);
	});
});
