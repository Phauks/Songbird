import { describe, expect, it } from 'vitest';
import { FrameTally, parseFrameReport, worthSending } from './frame-health.ts';

const HZ60 = 1000 / 60;

describe('FrameTally', () => {
	it('counts the frames missing from each long gap', () => {
		const tally = new FrameTally();
		tally.frame(0, HZ60);
		for (let i = 0; i < 97; i++) tally.frame(HZ60, HZ60);
		tally.frame(HZ60 * 2, HZ60);
		tally.frame(HZ60 * 4, HZ60);
		const report = tally.take(60);
		expect(report.frames).toBe(100);
		expect(report.dropped).toBe(4);
		expect(report.worstGapMs).toBe(67);
		expect(worthSending(report)).toBe(true);
	});

	it('takes a hidden page or a stopped loop as a pause, not dropped frames', () => {
		const tally = new FrameTally();
		for (let i = 0; i < 100; i++) tally.frame(HZ60, HZ60);
		tally.frame(5000, HZ60);
		const report = tally.take(60);
		expect(report.dropped).toBe(0);
		expect(report.worstGapMs).toBe(17);
		expect(worthSending(report)).toBe(false);
	});

	it('names the slowest script of the long frames and starts again after a report', () => {
		const tally = new FrameTally();
		tally.frame(HZ60, HZ60);
		tally.longFrame({ duration: 80, scripts: [{ duration: 30, sourceURL: 'https://x.test/_app/a.js?v=1', sourceFunctionName: 'paint' }] });
		tally.longFrame({ duration: 140, scripts: [{ duration: 90, sourceURL: 'https://x.test/_app/b.js', sourceFunctionName: '', invoker: 'FrameRequestCallback' }] });
		const report = tally.take(60);
		expect(report.longFrames).toBe(2);
		expect(report.longestMs).toBe(140);
		expect(report.slowScript).toBe('FrameRequestCallback (b.js) 90 ms');
		expect(worthSending(report)).toBe(true);
		expect(tally.take(60)).toMatchObject({ frames: 0, dropped: 0, longFrames: 0, slowScript: null });
	});

	it('sends nothing when no frames ran', () => {
		expect(worthSending(new FrameTally().take(60))).toBe(false);
	});
});

describe('parseFrameReport', () => {
	it('reads a frame report and refuses other messages', () => {
		const report = { seconds: 60, frames: 10, dropped: 1, slowScript: null };
		expect(parseFrameReport(JSON.stringify({ type: 'frameReport', report }))).toEqual(report);
		expect(parseFrameReport(JSON.stringify({ type: 'soundReport', report }))).toBeNull();
		expect(parseFrameReport(JSON.stringify({ type: 'frameReport', report: { nested: {} } }))).toBeNull();
	});
});
