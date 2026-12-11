import { describe, expect, it } from 'vitest';
import type { GpuOffer } from '../ports.ts';
import {
	DEFAULT_RENTED_GPU_SETTINGS as DEFAULTS,
	budgetShare,
	inCountry,
	allowedCards,
	cardPriceSearches,
	CARD_PRICE_CAP,
	lowestByCard,
	CUSTOM_TIER,
	gpuSeries,
	keyLooksRight,
	signInFailure,
	maskEmail,
	gpuCardState,
	stepGpuLimit,
	cannotStart,
	failsafe,
	hourlyCost,
	machineLabel,
	offerFilter,
	offerFits,
	offerSearches,
	parseRentedGpuSettings,
	gpuTier,
	isGpuProblem,
	isRateLimited,
	widerSearch,
	ENOUGH_OFFERS,
	START_SEARCH_ROWS,
	PREFERRED_HOST_ROWS,
	CARD_PRICE_ROWS,
	pastStartDeadline,
	preferences,
	raceSize,
	processorPower,
	rankOffers,
	runCost,
	separationPlace,
	songDataGb,
	spentTonight,
	START_TIMEOUT_MS,
	workerArgs,
	WORKER_ENGINE,
	cardSpeed,
	fasterFirst,
	workerReadiness,
	workerTimers,
	type MachinePreferences,
	type RentedGpuSettings
} from './rented-gpu.ts';

/** The best offer, as the race rents first. */
const pickOffer = (offers: readonly GpuOffer[], settings: RentedGpuSettings) => rankOffers(offers, settings)[0] ?? null;
import { WORKER_PROFILE } from './worker-profile.ts';

const on: RentedGpuSettings = { ...DEFAULTS };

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
	it('has a budget and time limits', () => {
		expect(DEFAULTS.nightBudget).toBeGreaterThan(0);
		expect(DEFAULTS.maxHours).toBeGreaterThan(0);
	});

	it('keeps only known settings and clamps numbers to safe limits', () => {
		expect(parseRentedGpuSettings({ on: false, maxHours: 500, idleMinutes: 1, junk: 1 })).toEqual({ maxHours: 24, idleMinutes: 5 });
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
	});
});

describe("the room's failsafe", () => {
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

	it('stops at the night budget', () => {
		expect(failsafe(ready, on, on.nightBudget, t0 + MIN)).toBe('budget');
	});

	it('gives up on a machine that never starts', () => {
		const starting = { startedAt: t0, lastJobAt: t0, busy: false };
		expect(failsafe(starting, on, 0, t0 + START_TIMEOUT_MS - 1)).toBeNull();
		expect(failsafe(starting, on, 0, t0 + START_TIMEOUT_MS)).toBe('start-timeout');
	});

	it('will not start a machine without a key or over budget', () => {
		expect(cannotStart(on, 0, false)).toBe('no-key');
		expect(cannotStart(on, 2, true)).toBe('budget');
		expect(cannotStart(on, 0.5, true)).toBeNull();
	});
});

describe("the machine's own failsafe", () => {
	it("ends after the room's limits, so the room normally stops it first", () => {
		const t = workerTimers(on);
		expect(t.maxSeconds).toBeGreaterThan(on.maxHours * 3600);
		expect(t.idleSeconds).toBeGreaterThan(on.idleMinutes * 60);
		expect(t.hardStopSeconds).toBeGreaterThan(t.maxSeconds);
	});

	it('passes the limits and the profile engine backend to the worker', () => {
		const args = workerArgs(on, '/tmp/songbird');
		expect(args.join(' ')).toContain(`--max-seconds ${workerTimers(on).maxSeconds}`);
		expect(args.join(' ')).toContain(`--backend ${WORKER_PROFILE.engine.backend}`);
		// The CUDA build is the bundle's only engine.
		expect(args.join(' ')).toContain('--engine /opt/songbird/tools/audio.cpp-cuda/audiocpp_cli');
		expect(WORKER_ENGINE).toBe('/opt/songbird/tools/audio.cpp-cuda/audiocpp_cli');
		expect(args.join(' ')).toContain(`--songs-at-once ${WORKER_PROFILE.tiers.budget.songsAtOnce}`);
		expect(workerArgs({ ...on, tier: 'fast' }, '/tmp/songbird').join(' ')).toContain(`--songs-at-once ${WORKER_PROFILE.tiers.fast.songsAtOnce}`);
		// No text model by default (story facts use simple rules), so no --text-model.
		if (WORKER_PROFILE.worker.textModel) expect(args.join(' ')).toContain(`--text-model ${WORKER_PROFILE.worker.textModel}`);
		else expect(args).not.toContain('--text-model');
		expect(args.join(' ')).toContain(`--downloads-at-once ${WORKER_PROFILE.worker.downloadsAtOnce}`);
		expect(args.join(' ')).toContain('--tools-dir /opt/songbird/tools');
		expect(args.join(' ')).toContain('--lyrics-bin /opt/songbird/songbird-lyrics');
		expect(machineLabel('abc')).toBe('songbird-abc');
	});
});

describe('where a song is separated', () => {
	it('uses a ready machine, and waits for one that is starting or about to be rented', () => {
		expect(separationPlace('ready', false)).toBe('rented');
		expect(separationPlace('starting', false)).toBe('wait');
		expect(separationPlace('none', false)).toBe('wait');
	});

	it('gives up when the machine failed or none can be rented', () => {
		expect(separationPlace('failed', false)).toBe('none');
		expect(separationPlace('none', true)).toBe('none');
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
			settings: DEFAULTS,
			phase: 'none' as const,
			spentTonight: 0
		};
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

	it('tells a network failure, a provider error and a fault of our own apart', () => {
		expect(signInFailure(new TypeError('Network connection lost.'))).toBe('unreachable');
		expect(signInFailure(new DOMException('timed out', 'TimeoutError'))).toBe('unreachable');
		expect(signInFailure(Object.assign(new Error('Vast.ai answered 500'), { status: 500 }))).toBe('provider');
		expect(signInFailure(new TypeError('Illegal invocation: function called with incorrect `this` reference.'))).toBe('failed');
		expect(signInFailure(new Error('bug'))).toBe('failed');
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
	const on = { ...DEFAULTS };

	it('prefers the chosen country when a machine there fits, even if dearer', () => {
		const offers = [offer('kr', 'South Korea, KR', 0.04), offer('us', 'Texas, US', 0.08), offer('us2', 'US', 0.09)];
		expect(pickOffer(offers, on)?.id).toBe('us');
		expect(pickOffer(offers, { ...on, countries: [] })?.id).toBe('kr');
	});

	it('takes any of several countries first, and only those when the host says so', () => {
		const offers = [offer('kr', 'South Korea, KR', 0.04), offer('ca', 'Quebec, CA', 0.06), offer('us', 'Texas, US', 0.08)];
		expect(pickOffer(offers, { ...on, countries: ['US', 'CA'] })?.id).toBe('ca');
		const only = { ...on, countries: ['DE'], onlyCountries: true };
		expect(offerFilter(only).countries).toEqual(['DE']);
		expect(pickOffer(offers, only)).toBeNull();
		expect(offerFilter({ ...on, countries: ['DE'] }).countries).toBeUndefined();
	});

	it('tries the fastest card first within the price, then the cheaper of equal cards', () => {
		const card = (id: string, gpu: string, dollarsPerHour: number) => ({ ...offer(id, 'Texas, US', dollarsPerHour), gpu });
		const fast = WORKER_PROFILE.cards.filter((c) => c.speedVs3060 !== null).sort((a, b) => b.speedVs3060! - a.speedVs3060!);
		const [top, next] = [fast[0]!.name, fast.at(-1)!.name];
		const offers = [card('slow', next, 0.05), card('top2', top, 0.12), card('top1', top, 0.11)];
		expect(pickOffer(offers, { ...on, maxDollarsPerHour: 0.2 })?.id).toBe('top1');
		expect(rankOffers(offers, { ...on, maxDollarsPerHour: 0.2 }).map((o) => o.id)).toEqual(['top1', 'top2', 'slow']);
		// A card with no measured speed comes after measured ones; among those, the newest series first.
		expect(fasterFirst('Tesla T4', top)).toBeGreaterThan(0);
		expect(fasterFirst('RTX 6090', 'Tesla T4')).toBeLessThan(0);
		expect(cardSpeed(top)).toBe(fast[0]!.speedVs3060);
		expect(gpuSeries('RTX 4060 Ti')).toBe(40);
		expect(gpuSeries('Tesla T4')).toBe(0);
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

	it('keeps country codes, or none for anywhere', () => {
		expect(parseRentedGpuSettings({ countries: ['ca', 'US', 'CA'] })).toEqual({ countries: ['CA', 'US'] });
		expect(parseRentedGpuSettings({ countries: [] })).toEqual({ countries: [] });
		expect(parseRentedGpuSettings({ countries: ['USA'] })).toBeNull();
		expect(parseRentedGpuSettings({ onlyCountries: true })).toEqual({ onlyCountries: true });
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
		expect(parseRentedGpuSettings({ tier: CUSTOM_TIER })).toEqual({ tier: CUSTOM_TIER });
	});

	it("uses the host's own price and cards with the custom tier", () => {
		const custom = { ...on, tier: CUSTOM_TIER, maxDollarsPerHour: 0.3, gpus: ['RTX 5060 Ti', 'RTX 4060 Ti'] };
		const f = offerFilter(custom);
		expect(f.maxDollarsPerHour).toBe(0.3);
		expect(f.gpus).toEqual(['RTX 5060 Ti', 'RTX 4060 Ti']);
		expect(gpuTier(custom)).toBe(WORKER_PROFILE.tiers.budget);
		expect(allowedCards(custom)).toEqual(['RTX 5060 Ti', 'RTX 4060 Ti']);
		// Budget allows any card, so every listed one shows as allowed.
		expect(allowedCards(on)).toHaveLength(WORKER_PROFILE.cards.length);
		expect(allowedCards(fast)).toEqual(WORKER_PROFILE.tiers.fast.gpus);
		expect(parseRentedGpuSettings({ gpus: ['RTX 4090', 'RTX 4090'] })).toEqual({ gpus: ['RTX 4090'] });
		expect(parseRentedGpuSettings({ gpus: ['Tesla T4'] })).toBeNull();
	});

	it("looks up card prices one series at a time, in the host's countries", () => {
		const searches = cardPriceSearches({ ...on, countries: ['US'] });
		expect(searches).toHaveLength(new Set(WORKER_PROFILE.cards.map((card) => card.series)).size);
		expect(searches[0].gpus).toContain('RTX 5090');
		expect(searches.every((search) => search.countries?.[0] === 'US' && search.maxDollarsPerHour === CARD_PRICE_CAP)).toBe(true);
		expect(cardPriceSearches({ ...on, countries: [] })[0].countries).toBeUndefined();
		expect(searches.every((search) => search.limit === CARD_PRICE_ROWS)).toBe(true);
		const cheap = { ...offer('a', { gpu: 'RTX 3060', dollarsPerHour: 0.1 }), storageDollarsPerGbMonth: 0 };
		expect(lowestByCard([cheap, { ...cheap, id: 'b', dollarsPerHour: 0.08 }, { ...cheap, id: 'c', gpu: 'RTX 4090', dollarsPerHour: 0.4 }])).toEqual({
			'RTX 3060': 0.08,
			'RTX 4090': 0.4
		});
	});

	it('lists every card with a series, and the 3060 as the speed reference', () => {
		expect(WORKER_PROFILE.cards.find((card) => card.name === 'RTX 3060')?.speedVs3060).toBe(1);
		for (const card of WORKER_PROFILE.cards) expect(gpuSeries(card.name)).toBe(card.series);
	});

	it("takes the tier's price cap and GPU list, not the host's price setting", () => {
		const f = offerFilter({ ...fast, maxDollarsPerHour: 0.05 });
		expect(f.maxDollarsPerHour).toBe(WORKER_PROFILE.tiers.fast.maxDollarsPerHour);
		expect(f.gpus).toEqual(WORKER_PROFILE.tiers.fast.gpus);
		expect(offerFits(offer('4090', { gpu: 'RTX 4090', gpuRamGb: 24, dollarsPerHour: 0.5 }), f)).toBe(true);
		expect(offerFits(offer('3060', { dollarsPerHour: 0.05 }), f)).toBe(false);
		expect(offerFits(offer('any', { gpu: 'Quadro P4000', gpuRamGb: 8 }), offerFilter(on))).toBe(true);
	});

	it('tries the stronger processor first among equal cards, whatever the price within the limit', () => {
		const machine = (id: string, dollarsPerHour: number, cpuCores?: number, cpuGhz?: number) => offer(id, { dollarsPerHour, cpuCores, cpuGhz });
		expect(processorPower({ cpuCores: 10, cpuGhz: 5 })).toBe(50);
		// No clock speed listed: a middle value stands in. No cores listed: last.
		expect(processorPower({ cpuCores: 10 })).toBe(30);
		expect(processorPower({})).toBe(0);
		const offers = [machine('unknown', 0.04), machine('few', 0.05, 4.5, 3.3), machine('many-slow', 0.06, 14, 3.3), machine('many-fast', 0.09, 10, 5), machine('many-slow-dear', 0.07, 14, 3.3)];
		expect(rankOffers(offers, { ...on, maxDollarsPerHour: 0.2 }).map((o) => o.id)).toEqual(['many-fast', 'many-slow', 'many-slow-dear', 'few', 'unknown']);
		// The card still comes first: a faster card with a weak processor beats a slower card with a strong one.
		const fast = WORKER_PROFILE.cards.filter((c) => c.speedVs3060 !== null).sort((a, b) => b.speedVs3060! - a.speedVs3060!);
		const cards = [offer('strong', { gpu: fast.at(-1)!.name, cpuCores: 16, cpuGhz: 5 }), offer('weak', { gpu: fast[0]!.name, cpuCores: 4, cpuGhz: 2 })];
		expect(rankOffers(cards, { ...on, maxDollarsPerHour: 0.2 }).map((o) => o.id)).toEqual(['weak', 'strong']);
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
		// Every row counts against the provider's daily search allowance (20,000 rows on Vast.ai).
		expect([general.limit, machines.limit, hosts.limit]).toEqual([START_SEARCH_ROWS, 1, PREFERRED_HOST_ROWS]);
		// The host's countries are searched first; the preferred machines anywhere.
		expect(general.countries).toEqual(on.countries.length ? on.countries : undefined);
		expect(machines.countries).toBeUndefined();
	});

	it('searches everywhere too when the host country has few offers, unless only it is allowed', () => {
		const general = { ...offerFilter({ ...on, countries: ['US'] }), countries: ['US'] };
		expect(widerSearch({ countries: ['US'], onlyCountries: false }, general, 3)).not.toHaveProperty('countries');
		expect(widerSearch({ countries: ['US'], onlyCountries: false }, general, ENOUGH_OFFERS)).toBeNull();
		expect(widerSearch({ countries: ['US'], onlyCountries: true }, general, 0)).toBeNull();
		expect(widerSearch({ countries: [], onlyCountries: false }, general, 0)).toBeNull();
	});

	it("starts from the tier's seed lists, then quick machines the host's rentals found", () => {
		const p = preferences(fast, ['77', WORKER_PROFILE.tiers.fast.preferredMachines[0]], ['900']);
		expect(p.machines).toEqual([...WORKER_PROFILE.tiers.fast.preferredMachines, '77']);
		expect(p.hosts).toEqual(WORKER_PROFILE.tiers.fast.preferredHosts);
		expect(p.avoidHosts).toEqual(['900']);
	});
});

describe('racing', () => {
	it("adds one machine once none is ready by the extra time, never past the host's number", () => {
		expect(raceSize(4, 3, 60, 0, 59_000)).toBe(3);
		expect(raceSize(4, 3, 60, 0, 60_000)).toBe(4);
		expect(raceSize(3, 3, 60, 0, 60_000)).toBe(3);
		expect(raceSize(1, 3, 60, 0, 0)).toBe(1);
		expect(raceSize(1, 3, 60, 0, 60_000)).toBe(1);
	});

	it('takes 1 to 3 machines to race, in whole numbers', () => {
		expect(parseRentedGpuSettings({ raceMachines: 0 })).toEqual({ raceMachines: 1 });
		expect(parseRentedGpuSettings({ raceMachines: 9 })).toEqual({ raceMachines: 3 });
		expect(parseRentedGpuSettings({ raceMachines: 2.4 })).toEqual({ raceMachines: 2 });
		expect(stepGpuLimit('raceMachines', 3, 1)).toBe(3);
		expect(stepGpuLimit('raceMachines', 2, -1)).toBe(1);
		expect(stepGpuLimit('raceMachines', 1, -1)).toBe(1);
	});

	it('keeps a ready worker, drops a failed one, and waits on one still checking', () => {
		expect(workerReadiness({ ok: true, ready: 'ready' })).toBe('ready');
		expect(workerReadiness({ ok: true, ready: 'failed' })).toBe('failed');
		expect(workerReadiness({ ok: true, ready: 'pending' })).toBe('pending');
		// A worker from before the checks answers health only once it is up.
		expect(workerReadiness({ ok: true })).toBe('ready');
	});
});

describe('reasons no machine can be had', () => {
	it('knows its own codes and nothing else', () => {
		expect(isGpuProblem('no-key')).toBe(true);
		expect(isGpuProblem('budget')).toBe(true);
		expect(isGpuProblem('failed')).toBe(false);
		expect(isGpuProblem(undefined)).toBe(false);
		expect(isGpuProblem('search-limit')).toBe(true);
		expect(isRateLimited({ status: 429 })).toBe(true);
		expect(isRateLimited({ status: 500 })).toBe(false);
		expect(isRateLimited('429')).toBe(false);
	});
});
