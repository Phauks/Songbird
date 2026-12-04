import { describe, expect, it } from 'vitest';
import type { DeviceProbe, ProbeStep, SetupInfo, StepTiming } from '../ports.ts';
import {
	checksFor,
	measuredSpeedFactor,
	parseResults,
	runChecks,
	scaleToSong,
	timingVerdict,
	type CheckContext,
	type DeviceCheck
} from './device-check.ts';
import { hardwareCheck } from './hardware.ts';
import { ALL_CHECKS } from './index.ts';
import { fullSongVocalRemovalCheck, vocalRemovalCheck, wordTimingCheck } from './prep-steps.ts';
import { guestsAnywhereCheck, rentedGpuCheck, songDownloadsCheck } from './setup-checks.ts';

/** A device that can time only the steps given, each with the timing given. */
function probe(timings: Partial<Record<ProbeStep, StepTiming>>, setup: SetupInfo = {}, notSetUp: ProbeStep[] = []): DeviceProbe {
	return {
		hardware: async () => ({ cpu: 'Test CPU', cores: 4, memoryBytes: 8e9, system: 'Linux', gpu: 'Test GPU', gpuBackend: 'vulkan', batteryPercent: 80 }),
		setup: async () => setup,
		stepState: async (step) => (step in timings ? 'ready' : notSetUp.includes(step) ? 'not-set-up' : 'not-here'),
		timeStep: async (step, _signal, clipSeconds) => {
			const timing = timings[step] as StepTiming;
			return clipSeconds ? { ...timing, clipSeconds, startSeconds: 0 } : timing;
		}
	};
}

const context = (p: DeviceProbe, platform: CheckContext['platform'] = 'desktop'): CheckContext => ({ platform, probe: p, signal: new AbortController().signal });

describe('timing rules', () => {
	it('scales a clip to a 4-minute song, start-up paid once', () => {
		// 30 s clip in 39 s of work is 1.3 s per second of song, plus 15 s start-up.
		expect(scaleToSong({ clipSeconds: 30, workSeconds: 39, startSeconds: 15 })).toBeCloseTo(15 + 1.3 * 240);
		expect(scaleToSong({ clipSeconds: 0, workSeconds: 1, startSeconds: 0 })).toBeNaN();
	});

	it('is slow when a song takes longer to prepare than to play', () => {
		expect(timingVerdict(200)).toBe('ready');
		expect(timingVerdict(240)).toBe('ready');
		expect(timingVerdict(330)).toBe('slow');
		expect(timingVerdict(Number.NaN)).toBe('failed');
	});
});

describe('checks', () => {
	it('every check has a unique id', () => {
		const ids = ALL_CHECKS.map((c) => c.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('hardware gives facts as codes, leaving out what the device cannot read', async () => {
		const result = await hardwareCheck.run(context(probe({})));
		expect(result.verdict).toBe('ready');
		expect(result.facts).toContainEqual({ code: 'cores', value: 4, unit: 'cores' });
		expect(result.facts).toContainEqual({ code: 'gpu-backend', value: 'vulkan' });
		expect(result.facts.some((f) => f.code === 'free-disk')).toBe(false);
	});

	it('a prep step is timed, scaled and judged', async () => {
		const result = await vocalRemovalCheck.run(context(probe({ separation: { clipSeconds: 30, workSeconds: 39, startSeconds: 15, engine: 'audio.cpp@v0.9.7 cpu' } })));
		expect(result.verdict).toBe('slow');
		expect(result.secondsPerSong).toBeCloseTo(327);
		expect(result.facts).toContainEqual({ code: 'per-song', value: 327, unit: 's' });
		expect(result.facts).toContainEqual({ code: 'engine', value: 'audio.cpp@v0.9.7 cpu' });
	});

	it('a step the device cannot run is not-here, one waiting for a model is not-set-up', async () => {
		expect((await wordTimingCheck.run(context(probe({})))).verdict).toBe('not-here');
		expect((await wordTimingCheck.run(context(probe({}, {}, ['alignment'])))).verdict).toBe('not-set-up');
	});

	it('the full-song speed test times a whole song in one go', async () => {
		const result = await fullSongVocalRemovalCheck.run(context(probe({ separation: { clipSeconds: 240, workSeconds: 200, startSeconds: 0 } })));
		expect(fullSongVocalRemovalCheck.cost).toBe('long');
		expect(result.secondsPerSong).toBeCloseTo(200);
		expect(result.verdict).toBe('ready');
	});

	it('set-up checks follow what the host set up', async () => {
		const run = async (check: DeviceCheck, setup: SetupInfo) => (await check.run(context(probe({}, setup)))).verdict;
		expect(await run(songDownloadsCheck, { downloader: '2026.11.30' })).toBe('ready');
		expect(await run(songDownloadsCheck, { downloader: null })).toBe('not-set-up');
		expect(await run(songDownloadsCheck, {})).toBe('not-here');
		expect(await run(guestsAnywhereCheck, { relay: 'reachable' })).toBe('cloud');
		expect(await run(guestsAnywhereCheck, { relay: 'unreachable' })).toBe('failed');
		expect(await run(guestsAnywhereCheck, { relay: 'off' })).toBe('not-set-up');
		expect(await run(rentedGpuCheck, { rentedGpu: 'on' })).toBe('cloud');
		expect(await run(rentedGpuCheck, { rentedGpu: 'off' })).toBe('not-set-up');
	});
});

describe('runChecks', () => {
	const long: DeviceCheck = { id: 'long-one', area: 'speed-test', cost: 'long', runsOn: ['desktop'], run: async () => ({ verdict: 'ready', facts: [] }) };
	const broken: DeviceCheck = { id: 'broken', area: 'stage', cost: 'quick', runsOn: ['desktop'], run: async () => { throw new Error('no WebGL 2'); } };
	const phoneOnly: DeviceCheck = { id: 'phone-only', area: 'stage', cost: 'instant', runsOn: ['android'], run: async () => ({ verdict: 'ready', facts: [] }) };

	it('runs up to the cost asked, in order, and reports each as it finishes', async () => {
		const heard: string[] = [];
		const results = await runChecks([hardwareCheck, long, broken, phoneOnly], context(probe({})), { now: () => 7, onResult: (r) => heard.push(r.id) });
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
		const results = await runChecks([long], context(probe({})), { upTo: 'long' });
		expect(results[0].verdict).toBe('ready');
	});

	it('a stop marks the remaining checks as stopped', async () => {
		const stop = new AbortController();
		stop.abort();
		const results = await runChecks([hardwareCheck], { platform: 'desktop', probe: probe({}), signal: stop.signal });
		expect(results[0]).toMatchObject({ verdict: 'failed', facts: [{ code: 'stopped', value: true }] });
	});

	it('lists only the checks a platform can run', () => {
		expect(checksFor('desktop', [hardwareCheck, phoneOnly]).map((c) => c.id)).toEqual(['hardware']);
	});
});

describe('saved results', () => {
	it('reads good results back and drops bad ones', () => {
		const saved = [
			{ id: 'vocal-removal', verdict: 'slow', facts: [{ code: 'per-song', value: 327, unit: 's' }, { code: 7 }], at: 1, secondsPerSong: 327 },
			{ id: 'x', verdict: 'great', facts: [], at: 1 },
			'junk'
		];
		expect(parseResults(saved)).toEqual([{ id: 'vocal-removal', verdict: 'slow', facts: [{ code: 'per-song', value: 327, unit: 's' }], at: 1, secondsPerSong: 327 }]);
		expect(parseResults({})).toEqual([]);
	});

	it('gives song prep this device own speed factor', () => {
		expect(measuredSpeedFactor([{ id: 'vocal-removal', verdict: 'slow', facts: [], at: 1, secondsPerSong: 327 }])).toBeCloseTo(327 / 240);
		expect(measuredSpeedFactor([])).toBeUndefined();
	});
});
