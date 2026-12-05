import { describe, expect, it } from 'vitest';
import {
	addEvent,
	ARCHIVE_PAGE,
	ARCHIVE_PAGES,
	archivePages,
	archiveSlot,
	badEvent,
	downloadLine,
	latestStart,
	leading,
	MAX_EVENTS,
	startClock, startStage, usualReadySeconds, type RentalEvent } from './rental-log.ts';

describe('rental log', () => {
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

	it('keeps the last pages of the archive in slots that go round', () => {
		expect(archivePages(0)).toEqual([]);
		expect(archivePages(3)).toEqual([0, 1, 2]);
		expect(archivePages(ARCHIVE_PAGES + 2)).toEqual(Array.from({ length: ARCHIVE_PAGES }, (_, i) => i + 2));
		expect(archiveSlot(ARCHIVE_PAGES + 2)).toBe(2);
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
	});
});
