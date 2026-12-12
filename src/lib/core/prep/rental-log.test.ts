import { describe, expect, it } from 'vitest';
import {
	addEvent,
	ARCHIVE_PAGE,
	badEvent,
	downloadLine,
	latestStart,
	leading,
	MAX_EVENTS,
	machineRows,
	newChecks,
	offerHardware,
	startClock, startStage, usualReadySeconds, type RentalEvent } from './rental-log.ts';

describe('rental log', () => {
	it('logs each start-up check and download once, in the order they finished', () => {
		const health = {
			checks: { engine: 'ok', 'lead-model': 'pending', youtube: 'failed: refused', 'beat-models': 'ok' },
			later: { 'lyrics-models': 'ok' },
			check_seconds: { engine: 6.36, youtube: 2.5, 'beat-models': 7.42, 'lyrics-models': 23.64 }
		};
		expect(newChecks(health, [])).toEqual([
			{ check: 'youtube', seconds: 2.5, ok: false },
			{ check: 'engine', seconds: 6.4, ok: true },
			{ check: 'beat-models', seconds: 7.4, ok: true },
			{ check: 'lyrics-models', seconds: 23.6, ok: true }
		]);
		expect(newChecks(health, ['youtube', 'engine', 'beat-models']).map((c) => c.check)).toEqual(['lyrics-models']);
		// An older worker without times, or no answer at all, adds no lines.
		expect(newChecks({ checks: { engine: 'ok' } }, [])).toEqual([]);
		expect(newChecks(null, [])).toEqual([]);
		expect(badEvent({ at: 1, code: 'check', machine: 'm', gpu: 'g', check: 'youtube', seconds: 2, ok: false })).toBe(true);
		expect(badEvent({ at: 1, code: 'check', machine: 'm', gpu: 'g', check: 'engine', seconds: 2, ok: true })).toBe(false);
	});

	it('keeps the newest lines, archives the oldest page, and finds the latest start from its search on', () => {
		let events: RentalEvent[] = [];
		const archived: RentalEvent[][] = [];
		for (let i = 0; i < MAX_EVENTS + 5; i++) {
			const added = addEvent(events, { at: i, code: 'found', count: i });
			events = added.events;
			if (added.archived) archived.push(added.archived);
		}
		expect(archived).toHaveLength(1);
		expect(archived[0]).toHaveLength(ARCHIVE_PAGE);
		expect(archived[0]![0]).toMatchObject({ count: 0 });
		expect(events).toHaveLength(MAX_EVENTS + 5 - ARCHIVE_PAGE);
		expect(events[0]).toMatchObject({ count: ARCHIVE_PAGE });

		const two: RentalEvent[] = [
			{ at: 1, code: 'search', price: 0.2, countries: ['US'] },
			{ at: 2, code: 'none-found' },
			{ at: 3, code: 'search', price: 0.2, countries: [] },
			{ at: 4, code: 'found', count: 3 }
		];
		expect(latestStart(two).map((e) => e.at)).toEqual([3, 4]);
		expect(latestStart([{ at: 1, code: 'found', count: 1 }])).toHaveLength(1);
	});


	it('logs the download at its start and at each quarter', () => {
		expect(downloadLine(undefined, undefined)).toBe(true);
		expect(downloadLine(undefined, 3)).toBe(true);
		expect(downloadLine(3, 20)).toBe(false);
		expect(downloadLine(20, 26)).toBe(true);
		expect(downloadLine(26, 49)).toBe(false);
		expect(downloadLine(74, 100)).toBe(true);
		expect(downloadLine(40, undefined)).toBe(false);
	});

	it('places a machine on the six steps', () => {
		expect(startStage({})).toEqual({ stage: 'machine', index: 2 });
		expect(startStage({ hello: { at: 1 } })).toEqual({ stage: 'bundle', index: 3 });
		expect(startStage({ hello: { at: 1 }, step: { name: 'bundle', bytes: 54, total: 88 } })).toEqual({ stage: 'bundle', index: 3, percent: 61 });
		expect(startStage({ step: { name: 'models' } })).toEqual({ stage: 'setup', index: 4 });
		expect(startStage({ step: { name: 'worker' } })).toEqual({ stage: 'checks', index: 5 });
		expect(startStage({ step: { name: 'worker' }, readyAt: 5 })).toEqual({ stage: 'ready', index: 6 });
	});

	it('finds the machine closest to ready', () => {
		const machines = [
			{ id: 'a', index: 3, percent: 20 },
			{ id: 'b', index: 3, percent: 62 },
			{ id: 'c', index: 2 }
		];
		expect(leading(machines)?.id).toBe('b');
		expect(leading([])).toBeNull();
	});

	it('works out the usual start and the clock', () => {
		expect(usualReadySeconds([])).toBeNull();
		expect(usualReadySeconds([90, 30, 60])).toBe(60);
		expect(usualReadySeconds([30, 60, 90, 120])).toBe(75);
		expect(startClock(72_400)).toBe('1:12');
		expect(startClock(-5)).toBe('0:00');
		expect(startClock(3_725_000)).toBe('1:02:05');
	});

	it('marks the lines that say something went wrong, which open the console', () => {
		expect(badEvent({ at: 1, code: 'song', title: 'Song', step: 'separating' })).toBe(false);
		expect(badEvent({ at: 1, code: 'song', title: 'Song', step: 'failed', problem: 'youtube-blocked' })).toBe(true);
		expect(badEvent({ at: 1, code: 'no-answer', times: 1 })).toBe(true);
		expect(badEvent({ at: 1, code: 'swap', why: 'stalled' })).toBe(true);
		expect(badEvent({ at: 1, code: 'stopped', reason: 'idle', cost: 0.1 })).toBe(false);
		expect(badEvent({ at: 1, code: 'stopped', reason: 'failed', cost: 0.1 })).toBe(true);
		expect(badEvent({ at: 1, code: 'dropped', machine: 'i1', gpu: 'RTX 3060', why: 'lost-race', cost: 0 })).toBe(false);
		expect(badEvent({ at: 1, code: 'dropped', machine: 'i1', gpu: 'RTX 3060', why: 'no-hello', cost: 0 })).toBe(true);
		expect(badEvent({ at: 1, code: 'dropped', machine: 'i1', gpu: 'RTX 3060', why: 'host', cost: 0 })).toBe(false);
	});

	it("gives a machine's speeds, cores and memory, leaving out what the listing does not say", () => {
		expect(offerHardware({ downMbps: 869.4, upMbps: 412.6, cpuCores: 5.6, ramGb: 31.6 })).toEqual({ downMbps: 869, upMbps: 413, cores: 5.6, ramGb: 32 });
		expect(offerHardware({ downMbps: 0, upMbps: 0 })).toEqual({ downMbps: 0, upMbps: 0 });
	});

	it('lists the machine at work, then every machine of the running start in the order rented', () => {
		const hardware = { downMbps: 800, upMbps: 400, cores: 8, ramGb: 32 };
		const rented = (machine: string, gpu: string): RentalEvent => ({ at: 1, code: 'rented', machine, gpu, place: 'Texas, US', price: 0.2, hardware });
		const candidate = (id: string, gpu: string) => ({ id, gpu, place: 'Texas, US', dollarsPerHour: 0.21, startedAt: 1, stage: 'bundle' as const, index: 3, hardware });
		const events: RentalEvent[] = [
			{ at: 0, code: 'search', price: 0.5, countries: ['US'] },
			rented('i1', 'RTX 5090'),
			rented('i2', 'RTX 4090'),
			{ at: 2, code: 'dropped', machine: 'i2', gpu: 'RTX 4090', why: 'host', cost: 0 },
			rented('i3', 'RTX 5080')
		];
		const rows = machineRows({ events, machines: [candidate('i1', 'RTX 5090'), candidate('i3', 'RTX 5080')] }, null);
		expect(rows.map((r) => [r.id, r.state])).toEqual([
			['i1', 'starting'],
			['i2', 'gone'],
			['i3', 'starting']
		]);
		expect(rows[1]).toMatchObject({ gpu: 'RTX 4090', dollarsPerHour: 0.2, hardware });
		expect(rows[0]).toMatchObject({ dollarsPerHour: 0.21, stage: 'bundle', index: 3 });

		// At work, with no start running: that machine alone; nothing at all after a failed start.
		expect(machineRows({ events, machines: [] }, { id: 'i1', gpu: 'RTX 5090', place: 'Texas, US', dollarsPerHour: 0.2, hardware }).map((r) => [r.id, r.state])).toEqual([['i1', 'working']]);
		expect(machineRows({ events, machines: [] }, null)).toEqual([]);
		expect(machineRows(null, null)).toEqual([]);
	});
});
