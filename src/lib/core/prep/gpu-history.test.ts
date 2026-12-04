import { describe, expect, it } from 'vitest';
import { emptyHistory, GOOD_READY_SECONDS, hostsToAvoid, LEARNED_DAYS, parseGpuHistory, quickMachines, recordFailure, recordReady } from './gpu-history.ts';

const DAY = 86_400_000;

describe('what this computer learns from its rentals', () => {
	it('tries machines that were ready quickly, quickest first, for a while', () => {
		let h = emptyHistory();
		h = recordReady(h, '10', 70, 0);
		h = recordReady(h, '11', 30, 0);
		h = recordReady(h, '12', GOOD_READY_SECONDS + 1, 0);
		expect(quickMachines(h, DAY)).toEqual(['11', '10']);
		expect(quickMachines(h, LEARNED_DAYS * DAY)).toEqual([]);
		// The latest time counts: a machine that got slow drops off.
		h = recordReady(h, '11', 200, DAY);
		expect(quickMachines(h, DAY)).toEqual(['10']);
	});

	it('skips a host that failed for the given days', () => {
		let h = recordFailure(emptyHistory(), '700', 'YouTube refused', 0);
		expect(hostsToAvoid(h, 6 * DAY, 7)).toEqual(['700']);
		expect(hostsToAvoid(h, 7 * DAY, 7)).toEqual([]);
		h = recordFailure(h, undefined, 'no host id', 0);
		expect(Object.keys(h.hosts)).toEqual(['700']);
	});

	it('reads back only well-formed entries', () => {
		const h = parseGpuHistory({
			machines: { '1': { readySeconds: 20, at: 5 }, 'bad id': { readySeconds: 1, at: 1 }, '2': { readySeconds: 'x', at: 1 } },
			hosts: { '3': { failedAt: 9, why: 'slow' }, '4': {} }
		});
		expect(h).toEqual({ machines: { '1': { readySeconds: 20, at: 5 } }, hosts: { '3': { failedAt: 9, why: 'slow' } } });
		expect(parseGpuHistory(null)).toEqual(emptyHistory());
	});

	it('keeps the file small', () => {
		let h = emptyHistory();
		for (let i = 0; i < 250; i++) h = recordFailure(h, String(i), 'x', i);
		expect(Object.keys(h.hosts)).toHaveLength(200);
		expect(h.hosts['249']).toBeDefined();
		expect(h.hosts['0']).toBeUndefined();
	});
});
