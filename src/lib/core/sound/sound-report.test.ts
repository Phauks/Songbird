import { describe, expect, it } from 'vitest';
import { MAX_REPORT_FIELDS, MAX_REPORT_TEXT, parseSoundReport, peakDb, reportAllowed } from './sound-report.ts';

const message = (report: unknown) => JSON.stringify({ type: 'soundReport', report });

describe('parseSoundReport', () => {
	it('keeps a flat record of short values', () => {
		expect(parseSoundReport(message({ state: 'running', rate: 48000, streamed: true, error: null }))).toEqual({ state: 'running', rate: 48000, streamed: true, error: null });
	});
	it('rounds numbers and turns bad numbers into null', () => {
		// JSON text with a number too large for a double, which parses as Infinity.
		expect(parseSoundReport('{"type":"soundReport","report":{"base":0.0123456,"bad":1e999}}')).toEqual({ base: 0.012, bad: null });
	});
	it('cuts long text', () => {
		expect(parseSoundReport(message({ agent: 'x'.repeat(500) }))?.agent).toHaveLength(MAX_REPORT_TEXT);
	});
	it('turns away other messages, nesting, odd keys and too many fields', () => {
		expect(parseSoundReport('{"type":"stageDelay","seconds":0.1}')).toBeNull();
		expect(parseSoundReport('not json')).toBeNull();
		expect(parseSoundReport(message({ nested: { a: 1 } }))).toBeNull();
		expect(parseSoundReport(message(['a']))).toBeNull();
		expect(parseSoundReport(message({ 'bad key': 1 }))).toBeNull();
		expect(parseSoundReport(message({}))).toBeNull();
		const many = Object.fromEntries(Array.from({ length: MAX_REPORT_FIELDS + 1 }, (_, i) => [`k${i}`, i]));
		expect(parseSoundReport(message(many))).toBeNull();
	});
});

describe('reportAllowed', () => {
	it('keeps a few a minute and forgets reports older than a minute', () => {
		const times: number[] = [];
		expect(reportAllowed(times, 0, 2)).toBe(true);
		expect(reportAllowed(times, 1000, 2)).toBe(true);
		expect(reportAllowed(times, 2000, 2)).toBe(false);
		expect(reportAllowed(times, 60_001, 2)).toBe(true);
		expect(times).toEqual([1000, 60_001]);
	});
});

describe('peakDb', () => {
	it('gives dBFS, with silence at -120', () => {
		expect(peakDb(1)).toBe(0);
		expect(peakDb(0.5)).toBe(-6);
		expect(peakDb(0)).toBe(-120);
		expect(peakDb(1e-9)).toBe(-120);
	});
});
