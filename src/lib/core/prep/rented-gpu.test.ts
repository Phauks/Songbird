import { describe, expect, it } from 'vitest';
import type { GpuOffer } from '../ports.ts';
import {
	DEFAULT_RENTED_GPU_SETTINGS as DEFAULTS,
	budgetShare,
	inCountry,
	keyLooksRight,
	maskEmail,
	gpuCardState,
	stepGpuLimit,
	cannotStart,
	failsafe,
	hourlyCost,
	keepRecentRuns,
	machineLabel,
	NIGHT_MS,
	offerFilter,
	offerFits,
	offerSearches,
	parseRentedGpuSettings,
	gpuTier,
	pastStartDeadline,
	pickOffer,
	preferences,
	raceSize,
	rankOffers,
	runCost,
	separationPlace,
	songDataGb,
	spentTonight,
	START_TIMEOUT_MS,
	workerArgs,
	workerReadiness,
	workerTimers,
	type MachinePreferences,
	type RentedGpuSettings
} from './rented-gpu.ts';
import { WORKER_PROFILE } from './worker-profile.ts';

const on: RentedGpuSettings = { ...DEFAULTS, on: true };

// Shaped like Vast.ai's RTX 3060 offers on 2026-12-04 (public offer search).
function offer(id: string, over: Partial<GpuOffer> = {}): GpuOffer {
	return {
		id,
		gpu: 'RTX 3060',
		gpuRamGb: 12,
		dollarsPerHour: 0.053,
		storageDollarsPerGbMonth: 0.2,
		downloadDollarsPerGb: 0.009,
		uploadDollarsPerGb: 0.009,
		reliability: 0.99,
		downMbps: 800,
		upMbps: 800,
		cuda: 13.2,
		place: 'Quebec, CA',
		...over
	};
}

const HOUR = 3_600_000;
const MIN = 60_000;

describe('settings', () => {
	it('is off by default, with a budget and time limits', () => {
		expect(DEFAULTS.on).toBe(false);
		expect(DEFAULTS.fallbackToLocal).toBe(true);
		expect(DEFAULTS.nightBudget).toBeGreaterThan(0);
		expect(DEFAULTS.maxHours).toBeGreaterThan(0);
	});

	it('keeps only known settings and clamps numbers to safe limits', () => {
		expect(parseRentedGpuSettings({ on: true, maxHours: 500, idleMinutes: 1, junk: 1 })).toEqual({ on: true, maxHours: 24, idleMinutes: 5 });
		expect(parseRentedGpuSettings({ maxDollarsPerHour: Number.NaN, provider: 'Not OK!' })).toBeNull();
		expect(parseRentedGpuSettings({ provider: 'vast' })).toEqual({ provider: 'vast' });
		expect(parseRentedGpuSettings('on')).toBeNull();
	});
});

describe('choosing a machine', () => {
	it('counts storage for the disk asked for in the hourly cost', () => {
		expect(hourlyCost(offer('a'), 20)).toBeCloseTo(0.053 + (0.2 * 20) / 720, 6);
	});

	it('refuses machines over the price, too small, unreliable, slow or with an old driver', () => {
		const f = offerFilter(on);
		expect(offerFits(offer('ok'), f)).toBe(true);
		expect(offerFits(offer('dear', { dollarsPerHour: 0.3 }), f)).toBe(false);
		expect(offerFits(offer('small', { gpuRamGb: 6 }), f)).toBe(false);
		expect(offerFits(offer('flaky', { reliability: 0.9 }), f)).toBe(false);
		expect(offerFits(offer('slow', { upMbps: 50 }), f)).toBe(false);
		expect(offerFits(offer('old', { cuda: 12.4 }), f)).toBe(false);
	});

	it('picks the cheapest night, counting data prices, then the more reliable', () => {
		const cheapHourDearData = offer('a', { dollarsPerHour: 0.05, downloadDollarsPerGb: 0.05 });
		const steady = offer('b', { dollarsPerHour: 0.06, downloadDollarsPerGb: 0.002 });
		expect(pickOffer([cheapHourDearData, steady], on)?.id).toBe('b');
		const twin = offer('c', { dollarsPerHour: 0.06, downloadDollarsPerGb: 0.002, reliability: 0.999 });
		expect(pickOffer([steady, twin], on)?.id).toBe('c');
		expect(pickOffer([offer('dear', { dollarsPerHour: 1 })], on)).toBeNull();
	});

	it('estimates a 4-minute song at about 4 MB up and 160 MB down', () => {
		const data = songDataGb(240);
		expect(data.up * 1024).toBeCloseTo(4, 1);
		expect(data.down * 1024).toBeGreaterThan(150);
		expect(data.down * 1024).toBeLessThan(170);
	});
});

describe('spending', () => {
	it('adds up machine time and data for tonight only', () => {
		const now = 100 * HOUR;
		const runs = [
			{ startedAt: now - 2 * HOUR, endedAt: now - HOUR, dollarsPerHour: 0.1, dataDollars: 0.01 },
			{ startedAt: now - 30 * MIN, dollarsPerHour: 0.2 },
			{ startedAt: now - 40 * HOUR, endedAt: now - 39 * HOUR, dollarsPerHour: 5 }
		];
		expect(runCost(runs[0], now)).toBeCloseTo(0.11, 6);
		expect(spentTonight(runs, now)).toBeCloseTo(0.11 + 0.1, 6);
		expect(keepRecentRuns(runs, now)).toHaveLength(2);
		expect(keepRecentRuns([{ startedAt: 0, endedAt: now - NIGHT_MS, dollarsPerHour: 1 }], now)).toHaveLength(0);
	});
});

describe("this computer's failsafe", () => {
	const t0 = 10 * HOUR;
	const ready = { startedAt: t0, readyAt: t0 + 3 * MIN, lastJobAt: t0 + 3 * MIN, busy: false };

	it('keeps a machine that is in use and within every limit', () => {
		expect(failsafe(ready, on, 0.1, t0 + 10 * MIN)).toBeNull();
	});

	it('stops a machine at the time limit even mid-song', () => {
		expect(failsafe({ ...ready, busy: true, lastJobAt: t0 + 4 * HOUR - MIN }, on, 0, t0 + 4 * HOUR)).toBe('max-hours');
	});

	it('stops an idle machine, but not one busy with a song', () => {
		expect(failsafe(ready, on, 0, t0 + 3 * MIN + 20 * MIN)).toBe('idle');
		expect(failsafe({ ...ready, busy: true }, on, 0, t0 + 3 * MIN + 20 * MIN)).toBeNull();
	});

	it('stops at the night budget and when the host turns it off', () => {
		expect(failsafe(ready, on, on.nightBudget, t0 + MIN)).toBe('budget');
		expect(failsafe(ready, { ...on, on: false }, 0, t0 + MIN)).toBe('turned-off');
	});

	it('gives up on a machine that never starts', () => {
		const starting = { startedAt: t0, lastJobAt: t0, busy: false };
		expect(failsafe(starting, on, 0, t0 + START_TIMEOUT_MS - 1)).toBeNull();
		expect(failsafe(starting, on, 0, t0 + START_TIMEOUT_MS)).toBe('start-timeout');
	});

	it('will not start a machine when off, without a key or over budget', () => {
		expect(cannotStart(DEFAULTS, 0, true)).toBe('off');
		expect(cannotStart(on, 0, false)).toBe('no-key');
		expect(cannotStart(on, 2, true)).toBe('budget');
		expect(cannotStart(on, 0.5, true)).toBeNull();
	});
});

describe("the machine's own failsafe", () => {
	it("ends after this computer's limits, so this computer normally stops it first", () => {
		const t = workerTimers(on);
		expect(t.maxSeconds).toBeGreaterThan(on.maxHours * 3600);
		expect(t.idleSeconds).toBeGreaterThan(on.idleMinutes * 60);
		expect(t.hardStopSeconds).toBeGreaterThan(t.maxSeconds);
	});

	it('passes the limits and the profile engine backend to the worker', () => {
		const args = workerArgs(on, '/tmp/songbird');
		expect(args.join(' ')).toContain(`--max-seconds ${workerTimers(on).maxSeconds}`);
		expect(args.join(' ')).toContain(`--backend ${WORKER_PROFILE.engine.backend}`);
		expect(args.join(' ')).toContain(`--songs-at-once ${WORKER_PROFILE.tiers.budget.songsAtOnce}`);
		expect(workerArgs({ ...on, tier: 'fast' }, '/tmp/songbird').join(' ')).toContain(`--songs-at-once ${WORKER_PROFILE.tiers.fast.songsAtOnce}`);
		expect(args.join(' ')).toContain(`--downloads-at-once ${WORKER_PROFILE.worker.downloadsAtOnce}`);
		expect(args.join(' ')).toContain('--tools-dir /opt/songbird/tools');
		expect(args.join(' ')).toContain('--lyrics-bin /opt/songbird/songbird-lyrics');
		expect(machineLabel('abc')).toBe('songbird-abc');
	});
});

describe('where a song is separated', () => {
	it('stays on this computer while the option is off', () => {
		expect(separationPlace(DEFAULTS, 'ready', false, 0)).toBe('local');
	});

	it('uses a ready machine, and waits a while for one that is starting', () => {
		expect(separationPlace(on, 'ready', false, 0)).toBe('rented');
		expect(separationPlace(on, 'starting', false, MIN)).toBe('wait');
		expect(separationPlace(on, 'none', false, 0)).toBe('wait');
	});

	it('falls back to this computer when the machine is late, failed or cannot be rented', () => {
		expect(separationPlace(on, 'starting', false, on.startWaitMinutes * MIN)).toBe('local');
		expect(separationPlace(on, 'failed', false, 0)).toBe('local');
		expect(separationPlace(on, 'none', true, 0)).toBe('local');
	});

	it('with no fallback, keeps waiting for a starting machine and gives up when none can be had', () => {
		const only = { ...on, fallbackToLocal: false };
		expect(separationPlace(only, 'starting', false, 60 * MIN)).toBe('wait');
		expect(separationPlace(only, 'failed', false, 0)).toBe('none');
		expect(separationPlace(only, 'none', true, 0)).toBe('none');
	});
});

describe('the admin card', () => {
	it('steps limits onto a grid and keeps them in range', () => {
		expect(stepGpuLimit('maxDollarsPerHour', 0.25, 1)).toBe(0.3);
		expect(stepGpuLimit('maxDollarsPerHour', 0.25, -1)).toBe(0.2);
		expect(stepGpuLimit('maxDollarsPerHour', 0.05, -1)).toBe(0.05);
		expect(stepGpuLimit('maxDollarsPerHour', 0.27, 1)).toBe(0.3);
		expect(stepGpuLimit('nightBudget', 2, 1)).toBe(2.5);
		expect(stepGpuLimit('nightBudget', 100, 1)).toBe(100);
		expect(stepGpuLimit('maxHours', 4, -1)).toBe(3.5);
		expect(stepGpuLimit('maxHours', 0.5, -1)).toBe(0.5);
		expect(stepGpuLimit('idleMinutes', 20, 1)).toBe(25);
		expect(stepGpuLimit('idleMinutes', 5, -1)).toBe(5);
	});

	it('shows what the machine is doing', () => {
		const status = {
			settings: { ...DEFAULTS, on: true },
			phase: 'none' as const,
			spentTonight: 0
		};
		expect(gpuCardState({ ...status, settings: DEFAULTS })).toBe('off');
		expect(gpuCardState({ ...status, phase: 'starting' })).toBe('starting');
		expect(gpuCardState({ ...status, phase: 'ready' })).toBe('running');
		expect(gpuCardState(status)).toBe('not-running');
		expect(gpuCardState({ ...status, phase: 'failed' })).toBe('not-running');
		expect(gpuCardState({ ...status, spentTonight: 2 })).toBe('budget-used');
	});

	it('fills the budget meter', () => {
		expect(budgetShare(0.5, 2)).toBe(0.25);
		expect(budgetShare(3, 2)).toBe(1);
		expect(budgetShare(1, 0)).toBe(1);
	});
});

describe('signing in', () => {
	it('only sends keys that could be keys', () => {
		expect(keyLooksRight('abcdef0123456789abcdef')).toBe(true);
		expect(keyLooksRight('  abcdef0123456789  ')).toBe(true);
		expect(keyLooksRight('short')).toBe(false);
		expect(keyLooksRight('has a space in it')).toBe(false);
		expect(keyLooksRight('ключ-ключ-ключ')).toBe(false);
	});

	it('shows enough of the email to tell accounts apart', () => {
		expect(maskEmail('trevor@gmail.com')).toBe('tr••••@gmail.com');
		expect(maskEmail('ab@x.io')).toBe('a••@x.io');
		expect(maskEmail('a@x.io')).toBe('••@x.io');
		expect(maskEmail('no-at-sign')).toBe('no-at-sign');
	});
});

describe('where the machine is', () => {
	const offer = (id: string, place: string, dollarsPerHour: number): GpuOffer => ({
		id,
		gpu: 'RTX 3060',
		gpuRamGb: 12,
		dollarsPerHour,
		storageDollarsPerGbMonth: 0.2,
		downloadDollarsPerGb: 0.01,
		uploadDollarsPerGb: 0.01,
		reliability: 0.99,
		downMbps: 500,
		upMbps: 500,
		cuda: 13,
		place
	});
	const on = { ...DEFAULTS, on: true };

	it('prefers the chosen country when a machine there fits, even if dearer', () => {
		const offers = [offer('kr', 'South Korea, KR', 0.04), offer('us', 'Texas, US', 0.08), offer('us2', 'US', 0.09)];
		expect(pickOffer(offers, on)?.id).toBe('us');
		expect(pickOffer(offers, { ...on, preferCountry: '' })?.id).toBe('kr');
	});

	it('falls back to anywhere when nothing fits there', () => {
		expect(pickOffer([offer('kr', 'South Korea, KR', 0.04), offer('us', 'Texas, US', 9)], on)?.id).toBe('kr');
	});

	it('reads the country from the end of the place', () => {
		expect(inCountry({ place: 'Quebec, CA' }, 'CA')).toBe(true);
		expect(inCountry({ place: 'US' }, 'us')).toBe(true);
		expect(inCountry({ place: '' }, 'US')).toBe(false);
		expect(inCountry({ place: 'Norway, NO' }, '')).toBe(true);
	});

	it('keeps a country code or anywhere', () => {
		expect(parseRentedGpuSettings({ preferCountry: 'ca' })).toEqual({ preferCountry: 'CA' });
		expect(parseRentedGpuSettings({ preferCountry: '' })).toEqual({ preferCountry: '' });
		expect(parseRentedGpuSettings({ preferCountry: 'USA' })).toBeNull();
	});
});

describe('GPU tiers and the start race', () => {
	const fast = { ...on, tier: 'fast' };

	it('uses the budget tier unless the host picks another that the profile has', () => {
		expect(gpuTier(on)).toBe(WORKER_PROFILE.tiers.budget);
		expect(gpuTier(fast)).toBe(WORKER_PROFILE.tiers.fast);
		expect(gpuTier({ tier: 'gone' })).toBe(WORKER_PROFILE.tiers.budget);
		expect(parseRentedGpuSettings({ tier: 'fast' })).toEqual({ tier: 'fast' });
		expect(parseRentedGpuSettings({ tier: 'gone' })).toBeNull();
	});

	it("takes the tier's price cap and GPU list, not the host's price setting", () => {
		const f = offerFilter({ ...fast, maxDollarsPerHour: 0.05 });
		expect(f.maxDollarsPerHour).toBe(WORKER_PROFILE.tiers.fast.maxDollarsPerHour);
		expect(f.gpus).toEqual(WORKER_PROFILE.tiers.fast.gpus);
		expect(offerFits(offer('4090', { gpu: 'RTX 4090', gpuRamGb: 24, dollarsPerHour: 0.5 }), f)).toBe(true);
		expect(offerFits(offer('3060', { dollarsPerHour: 0.05 }), f)).toBe(false);
		expect(offerFits(offer('any', { gpu: 'Quadro P4000', gpuRamGb: 8 }), offerFilter(on))).toBe(true);
	});

	it('ranks every fitting offer so the race can rent the next when one fails', () => {
		const ranked = rankOffers([offer('b', { dollarsPerHour: 0.07 }), offer('dear', { dollarsPerHour: 1 }), offer('a')], on);
		expect(ranked.map((o) => o.id)).toEqual(['a', 'b']);
		expect(pickOffer([], on)).toBeNull();
	});

	it('gives up on a starting machine after the deadline, never on a ready one', () => {
		expect(pastStartDeadline({ startedAt: 0 }, 179_000, 180)).toBe(false);
		expect(pastStartDeadline({ startedAt: 0 }, 180_000, 180)).toBe(true);
		expect(pastStartDeadline({ startedAt: 0, readyAt: 10 }, 999_000, 180)).toBe(false);
	});
});

describe('preferred machines', () => {
	const fast = { ...on, tier: 'fast' };
	const prefs = (machines: string[], hosts: string[] = [], avoidHosts: string[] = []): MachinePreferences => ({ machines, hosts, avoidHosts });

	it('tries listed machines first, in list order, then listed hosts, then the usual ranking', () => {
		const offers = [
			offer('cheap', { machineId: '1' }),
			offer('listed-second', { machineId: '20', dollarsPerHour: 0.12 }),
			offer('listed-first', { machineId: '30', dollarsPerHour: 0.15 }),
			offer('home', { machineId: '4', place: 'Texas, US', dollarsPerHour: 0.1 }),
			offer('host-mate', { machineId: '5', hostId: '700', dollarsPerHour: 0.11 })
		];
		expect(rankOffers(offers, on, prefs(['30', '20'], ['700'])).map((o) => o.id)).toEqual(['listed-first', 'listed-second', 'host-mate', 'home', 'cheap']);
		expect(rankOffers(offers, on, prefs([])).map((o) => o.id)).toEqual(['home', 'cheap', 'host-mate', 'listed-second', 'listed-first']);
	});

	it('still skips a listed machine that does not fit the tier', () => {
		expect(rankOffers([offer('dear', { machineId: '30', dollarsPerHour: 5 })], on, prefs(['30']))).toEqual([]);
	});

	it('lets only preferred machines and hosts cost more than the data cap, and lists each offer once', () => {
		const cap = WORKER_PROFILE.machine.maxDataInDollarsPerGb;
		const dear = { uploadDollarsPerGb: cap * 2 };
		const offers = [offer('dear', { ...dear, machineId: '1' }), offer('dear-listed', { ...dear, machineId: '30' }), offer('dear-host', { ...dear, hostId: '700' })];
		expect(rankOffers([...offers, offers[1]], on, prefs(['30'], ['700'])).map((o) => o.id)).toEqual(['dear-listed', 'dear-host']);
	});

	it('never rents an avoided host or an excluded GPU', () => {
		const avoided = WORKER_PROFILE.machine.avoidHosts[0];
		const offers = [
			offer('profile-avoided', { hostId: avoided }),
			offer('learned-avoided', { hostId: '900' }),
			offer('t4', { gpu: WORKER_PROFILE.machine.excludeGpus[0], gpuRamGb: 16 }),
			offer('fine', { hostId: '901' })
		];
		expect(rankOffers(offers, on, prefs(['900'], [], ['900'])).map((o) => o.id)).toEqual(['fine']);
	});

	it('searches the preferred machines and hosts on their own, without the data cap', () => {
		const [general, machines, hosts] = offerSearches(on, prefs(['30'], ['700'], ['900']));
		expect(general.maxDataInDollarsPerGb).toBe(WORKER_PROFILE.machine.maxDataInDollarsPerGb);
		expect(general.avoidHosts).toEqual([...WORKER_PROFILE.machine.avoidHosts, '900']);
		expect(general.excludeGpus).toEqual(WORKER_PROFILE.machine.excludeGpus);
		expect(machines).toMatchObject({ onlyMachines: ['30'], maxDataInDollarsPerGb: undefined });
		expect(hosts).toMatchObject({ onlyHosts: ['700'], maxDataInDollarsPerGb: undefined });
		expect(offerSearches(on, prefs([]))).toHaveLength(1);
	});

	it("starts from the tier's seed lists, then quick machines this computer learned", () => {
		const p = preferences(fast, ['77', WORKER_PROFILE.tiers.fast.preferredMachines[0]], ['900']);
		expect(p.machines).toEqual([...WORKER_PROFILE.tiers.fast.preferredMachines, '77']);
		expect(p.hosts).toEqual(WORKER_PROFILE.tiers.fast.preferredHosts);
		expect(p.avoidHosts).toEqual(['900']);
	});
});

describe('racing', () => {
	it('adds one machine once none is ready by the extra time', () => {
		expect(raceSize(3, 60, 0, 59_000)).toBe(3);
		expect(raceSize(3, 60, 0, 60_000)).toBe(4);
	});

	it('keeps a ready worker, drops a failed one, and waits on one still checking', () => {
		expect(workerReadiness({ ok: true, ready: 'ready' })).toBe('ready');
		expect(workerReadiness({ ok: true, ready: 'failed' })).toBe('failed');
		expect(workerReadiness({ ok: true, ready: 'pending' })).toBe('pending');
		// A worker from before the checks answers health only once it is up.
		expect(workerReadiness({ ok: true })).toBe('ready');
	});
});
