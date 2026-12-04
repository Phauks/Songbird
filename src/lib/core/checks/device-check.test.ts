import { describe, expect, it } from 'vitest';
import type { DeviceProbe, SetupInfo } from '../ports.ts';
import { checksFor, parseResults, runChecks, type CheckContext, type DeviceCheck } from './device-check.ts';
import { hardwareCheck } from './hardware.ts';
import { ALL_CHECKS } from './index.ts';
import { gpuOffersCheck, gpuWorkerCheck, guestsAnywhereCheck, rentedGpuCheck } from './setup-checks.ts';

/** A stand-in device with the set-up, offers and worker given. */
function probe(setup: SetupInfo = {}, offers: { gpu: string; dollarsPerHour: number }[] = [], worker = true): DeviceProbe {
	return {
		hardware: async () => ({ cpu: 'Test CPU', cores: 4, memoryBytes: 8e9, system: 'Linux', batteryPercent: 80 }),
		setup: async () => setup,
		gpuOffers: async () => offers,
		gpuWorkerPublished: async () => worker
	};
}

const context = (p: DeviceProbe, platform: CheckContext['platform'] = 'desktop'): CheckContext => ({ platform, probe: p, signal: new AbortController().signal });
const verdict = async (check: DeviceCheck, p: DeviceProbe) => (await check.run(context(p))).verdict;

describe('checks', () => {
	it('every check has a unique id', () => {
		const ids = ALL_CHECKS.map((c) => c.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('hardware gives facts as codes, leaving out what the device cannot read', async () => {
		const result = await hardwareCheck.run(context(probe()));
		expect(result.verdict).toBe('ready');
		expect(result.facts).toContainEqual({ code: 'cores', value: 4, unit: 'cores' });
		expect(result.facts).toContainEqual({ code: 'battery', value: 80, unit: 'percent' });
		expect(result.facts.some((f) => f.code === 'free-disk')).toBe(false);
	});

	it('the rented GPU account: set up, accepted or refused', async () => {
		const kept = await rentedGpuCheck.run(context(probe({ rental: { provider: 'Vast.ai', key: 'kept', balance: 4.5 } })));
		expect(kept.verdict).toBe('cloud');
		expect(kept.facts).toContainEqual({ code: 'balance', value: 4.5 });
		expect(await verdict(rentedGpuCheck, probe({ rental: { provider: 'Vast.ai', key: 'none' } }))).toBe('not-set-up');
		expect(await verdict(rentedGpuCheck, probe({ rental: { provider: 'Vast.ai', key: 'refused' } }))).toBe('failed');
		expect(await verdict(rentedGpuCheck, probe({}))).toBe('not-here');
	});

	it('offers: the cheapest machine within the limits, or none', async () => {
		const signedIn: SetupInfo = { rental: { provider: 'Vast.ai', key: 'kept' } };
		const result = await gpuOffersCheck.run(context(probe(signedIn, [{ gpu: 'RTX 3060', dollarsPerHour: 0.0724 }, { gpu: 'RTX 3060 Ti', dollarsPerHour: 0.0651 }])));
		expect(result.verdict).toBe('cloud');
		expect(result.facts).toContainEqual({ code: 'cheapest-gpu', value: 'RTX 3060 Ti' });
		expect(result.facts).toContainEqual({ code: 'cheapest-per-hour', value: 0.065 });
		expect(await verdict(gpuOffersCheck, probe(signedIn, []))).toBe('failed');
		expect(await verdict(gpuOffersCheck, probe({ rental: { provider: 'Vast.ai', key: 'none' } }))).toBe('not-set-up');
	});

	it('the worker program for this version is published or not', async () => {
		expect(await verdict(gpuWorkerCheck, probe({}, [], true))).toBe('ready');
		expect(await verdict(gpuWorkerCheck, probe({}, [], false))).toBe('failed');
	});

	it('guests from anywhere follow the relay', async () => {
		expect(await verdict(guestsAnywhereCheck, probe({ relay: 'reachable' }))).toBe('cloud');
		expect(await verdict(guestsAnywhereCheck, probe({ relay: 'unreachable' }))).toBe('failed');
		expect(await verdict(guestsAnywhereCheck, probe({ relay: 'off' }))).toBe('not-set-up');
	});
});

describe('runChecks', () => {
	const long: DeviceCheck = { id: 'long-one', area: 'speed-test', cost: 'long', runsOn: ['desktop'], run: async () => ({ verdict: 'ready', facts: [] }) };
	const broken: DeviceCheck = { id: 'broken', area: 'stage', cost: 'quick', runsOn: ['desktop'], run: async () => { throw new Error('no WebGL 2'); } };
	const phoneOnly: DeviceCheck = { id: 'phone-only', area: 'stage', cost: 'instant', runsOn: ['android'], run: async () => ({ verdict: 'ready', facts: [] }) };

	it('runs up to the cost asked, in order, and reports each as it finishes', async () => {
		const heard: string[] = [];
		const results = await runChecks([hardwareCheck, long, broken, phoneOnly], context(probe()), { now: () => 7, onResult: (r) => heard.push(r.id) });
		expect(results.map((r) => [r.id, r.verdict])).toEqual([
			['hardware', 'ready'],
			['broken', 'failed'],
			['phone-only', 'not-here']
		]);
		expect(results[1].facts).toEqual([{ code: 'error', value: 'no WebGL 2' }]);
		expect(heard).toEqual(['hardware', 'broken', 'phone-only']);
		expect(results.every((r) => r.at === 7)).toBe(true);
	});

	it('includes long checks only when asked', async () => {
		const results = await runChecks([long], context(probe()), { upTo: 'long' });
		expect(results[0].verdict).toBe('ready');
	});

	it('a stop marks the remaining checks as stopped', async () => {
		const stop = new AbortController();
		stop.abort();
		const results = await runChecks([hardwareCheck], { platform: 'desktop', probe: probe(), signal: stop.signal });
		expect(results[0]).toMatchObject({ verdict: 'failed', facts: [{ code: 'stopped', value: true }] });
	});

	it('lists only the checks a platform can run', () => {
		expect(checksFor('desktop', [hardwareCheck, phoneOnly]).map((c) => c.id)).toEqual(['hardware']);
	});
});

describe('saved results', () => {
	it('reads good results back and drops bad ones', () => {
		const saved = [
			{ id: 'gpu-offers', verdict: 'cloud', facts: [{ code: 'offers', value: 12 }, { code: 7 }], at: 1 },
			{ id: 'x', verdict: 'great', facts: [], at: 1 },
			'junk'
		];
		expect(parseResults(saved)).toEqual([{ id: 'gpu-offers', verdict: 'cloud', facts: [{ code: 'offers', value: 12 }], at: 1 }]);
		expect(parseResults({})).toEqual([]);
	});
});
