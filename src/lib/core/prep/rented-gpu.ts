/**
 * Rules for preparing songs on a rented GPU machine. Every song is prepared on one; there is no
 * switch to turn it off (Trevor, 2026-12-04: "you must use a rented GPU"). Nothing here names
 * a provider: the provider is an adapter behind the `GpuRental` port (relay/src/gpu-providers.ts), so it
 * can be removed or swapped without touching these rules (Trevor, 2026-12-04: "design port and
 * seams so it can easily be removed if deemed ineffective").
 *
 * The machine connects out to the room that rented it (processor/src/tunnel.rs). Machines are
 * stopped by several separate failsafes (Trevor, 2026-12-04: "need failsafes ... to kill machines
 * if they go for too long"):
 *
 * 1. the room stops the machine at the host's time, idle and money limits (`failsafe`);
 * 2. the worker on the machine ends itself a little later on its own clocks, and its start
 *    script then deletes the machine, so it ends even if the room cannot reach it (`workerTimers`);
 * 3. the start script also deletes the machine at a hard limit, whatever the worker does;
 * 4. Songbird deletes its machines when it closes, and any left over when it starts.
 */
import type { MachineHardware, RentalStatus } from './rental-log.ts';
import type { GpuAccount, GpuOffer, GpuOfferFilter } from '../ports.ts';
import { WORKER_HOME, WORKER_PROFILE, type GpuTier } from './worker-profile.ts';

export interface RentedGpuSettings {
	/** Which adapter rents machines (relay/src/gpu-providers.ts). */
	provider: string;
	/** With the `custom` tier: never rent a machine that costs more an hour than this, storage included. */
	maxDollarsPerHour: number;
	/** Stop, and start no more, once tonight's machines have cost this much. */
	nightBudget: number;
	/** Stop a machine after this many hours, busy or not. */
	maxHours: number;
	/** Stop a machine after this many minutes without a song. */
	idleMinutes: number;
	/** Kept for saved settings; songs wait for the machine as long as its start deadline allows. */
	startWaitMinutes: number;
	minGpuRamGb: number;
	/** 0 to 1. */
	minReliability: number;
	/**
	 * Two-letter country codes whose machines are picked first when any fits; empty for anywhere
	 * (Trevor, 2026-12-04: "prefer US based gpu when possible", and a "Server Location" setting
	 * that picks countries, United States by default).
	 */
	countries: string[];
	/** Rent only in `countries`; songs wait while none there fits. */
	onlyCountries: boolean;
	/**
	 * A GPU tier in worker/profile.json, such as `budget` or `fast`, which sets the price and
	 * cards; or `custom`, for the host's own `maxDollarsPerHour` and `gpus` (Trevor, 2026-12-04:
	 * "Budget and Fast become presets").
	 */
	tier: string;
	/** With the `custom` tier: the cards allowed (worker/profile.json `cards`). */
	gpus: string[];
	/**
	 * Machines rented at once at a start, keeping the first one ready; never more than this
	 * (Trevor, 2026-12-05: "allow setting how many machines to race, 1-3, in gpu settings").
	 */
	raceMachines: number;
}

/** The tier name for the host's own price and cards. */
export const CUSTOM_TIER = 'custom';

export const DEFAULT_RENTED_GPU_SETTINGS: RentedGpuSettings = {
	provider: 'vast',
	// Our own choice: about three times the cheapest RTX 3060 on Vast.ai on 2026-12-04 ($0.056 an
	// hour, its public offer search), so a few dozen machines stay in reach.
	maxDollarsPerHour: 0.25,
	nightBudget: 2,
	maxHours: 4,
	idleMinutes: 20,
	startWaitMinutes: 8,
	// HT-Demucs needs far less (the GPU models thread measured under 2 GB); a tier may ask for more.
	minGpuRamGb: 8,
	minReliability: 0.97,
	countries: ['US'],
	onlyCountries: false,
	tier: 'budget',
	gpus: [],
	raceMachines: 3
};

/** Limits on what the host may set, so a typo cannot rent a machine for a week. */
const LIMITS = {
	maxDollarsPerHour: [0.01, 5],
	nightBudget: [0.1, 100],
	maxHours: [0.25, 24],
	idleMinutes: [5, 240],
	startWaitMinutes: [1, 30],
	minGpuRamGb: [4, 96],
	minReliability: [0, 1],
	raceMachines: [1, 3]
} as const;

/** Changes the host sent, checked and clamped; null when nothing usable was sent. */
export function parseRentedGpuSettings(input: unknown): Partial<RentedGpuSettings> | null {
	if (!input || typeof input !== 'object') return null;
	const raw = input as Record<string, unknown>;
	const out: Partial<RentedGpuSettings> = {};
	if (typeof raw.provider === 'string' && /^[a-z0-9-]{1,32}$/.test(raw.provider)) out.provider = raw.provider;
	if (Array.isArray(raw.countries) && raw.countries.length <= 40 && raw.countries.every((c) => typeof c === 'string' && /^[A-Za-z]{2}$/.test(c)))
		out.countries = [...new Set((raw.countries as string[]).map((c) => c.toUpperCase()))];
	if (typeof raw.tier === 'string' && (raw.tier === CUSTOM_TIER || Object.hasOwn(WORKER_PROFILE.tiers, raw.tier))) out.tier = raw.tier;
	const known = new Set(WORKER_PROFILE.cards.map((card) => card.name));
	if (Array.isArray(raw.gpus) && raw.gpus.every((g) => typeof g === 'string' && known.has(g))) out.gpus = [...new Set(raw.gpus as string[])];
	for (const key of ['onlyCountries'] as const) if (typeof raw[key] === 'boolean') out[key] = raw[key];
	for (const [key, [min, max]] of Object.entries(LIMITS) as [keyof typeof LIMITS, readonly [number, number]][]) {
		const value = raw[key];
		if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(max, Math.max(min, key === 'raceMachines' ? Math.round(value) : value));
	}
	return Object.keys(out).length ? out : null;
}

// ---------------------------------------------------------------------------------------------
// The worker and what it runs on.

/** The image, the models and a few songs' work files (worker/profile.json). */
export const WORKER_DISK_GB = WORKER_PROFILE.machine.diskGb;

/**
 * A song's data in GB, by our own arithmetic: YouTube's M4A is about 1 MB a minute up, and four
 * 16-bit stereo stems at 44.1 kHz are 4 x 44,100 x 2 x 2 bytes a second, about 40 MB a minute, down.
 */
export function songDataGb(seconds: number): { up: number; down: number } {
	const minutes = seconds / 60;
	return { up: minutes / 1024, down: (minutes * 4 * 44_100 * 2 * 2 * 60) / 1024 ** 3 };
}

/** What a machine costs an hour with the disk Songbird asks for. Months are taken as 30 days. */
export function hourlyCost(offer: GpuOffer, diskGb = WORKER_DISK_GB): number {
	return offer.dollarsPerHour + (offer.storageDollarsPerGbMonth * diskGb) / (30 * 24);
}

/** The host's tier, or the budget one when the saved name is no longer in the profile. */
export function gpuTier(settings: Pick<RentedGpuSettings, 'tier'>): GpuTier {
	return WORKER_PROFILE.tiers[settings.tier] ?? WORKER_PROFILE.tiers.budget;
}

/**
 * What a machine must have. A preset tier sets the price cap and GPUs (Trevor, 2026-12-04: a fast
 * tier for people who expect a fast experience); `custom` uses the host's own (machineChoice).
 */
export function offerFilter(settings: RentedGpuSettings): GpuOfferFilter {
	const tier = gpuTier(settings);
	const choice = machineChoice(settings);
	return {
		maxDollarsPerHour: choice.maxDollarsPerHour,
		minGpuRamGb: Math.max(settings.minGpuRamGb, tier.minVramGb),
		minReliability: settings.minReliability,
		// worker/profile.json: fast enough that the image and models arrive in seconds.
		minMbps: WORKER_PROFILE.machine.minDownMbps,
		minCuda: WORKER_PROFILE.machine.minCuda,
		diskGb: WORKER_DISK_GB,
		gpus: choice.gpus,
		...(settings.onlyCountries && settings.countries.length ? { countries: settings.countries } : {}),
		minCpuCores: WORKER_PROFILE.machine.minCpuCores,
		maxDataInDollarsPerGb: WORKER_PROFILE.machine.maxDataInDollarsPerGb,
		excludeGpus: WORKER_PROFILE.machine.excludeGpus,
		avoidHosts: WORKER_PROFILE.machine.avoidHosts
	};
}

/** Machines and hosts tried first, and hosts never rented. */
export interface MachinePreferences {
	machines: readonly string[];
	hosts: readonly string[];
	/** Hosts the host's rentals taught to skip for now, on top of the profile's list. */
	avoidHosts: readonly string[];
}

/**
 * The price cap and cards a search uses: the tier's for a preset, the host's own for `custom`.
 * An empty card list allows any card.
 */
export function machineChoice(settings: Pick<RentedGpuSettings, 'tier' | 'maxDollarsPerHour' | 'gpus'>): { maxDollarsPerHour: number; gpus: string[] } {
	if (settings.tier === CUSTOM_TIER) return { maxDollarsPerHour: settings.maxDollarsPerHour, gpus: settings.gpus };
	const tier = gpuTier(settings);
	return { maxDollarsPerHour: tier.maxDollarsPerHour, gpus: tier.gpus };
}

/** The cards a preset or the host allows, by name; every listed card when any card goes. */
export function allowedCards(settings: Pick<RentedGpuSettings, 'tier' | 'maxDollarsPerHour' | 'gpus'>): string[] {
	const { gpus } = machineChoice(settings);
	return gpus.length ? gpus : WORKER_PROFILE.cards.map((card) => card.name);
}

/** The RTX series of a GPU name ("RTX 4060 Ti" is 40), or 0 when it has none. */
export function gpuSeries(gpu: string): number {
	const match = /RTX\s*([1-9])0\d{2}/i.exec(gpu);
	return match ? Number(match[1]) * 10 : 0;
}

/**
 * How many times faster than an RTX 3060 a card prepares a song (worker/profile.json
 * `speedVs3060`), or null when it was not measured.
 */
export function cardSpeed(gpu: string): number | null {
	return WORKER_PROFILE.cards.find((card) => card.name === gpu)?.speedVs3060 ?? null;
}

/**
 * Fastest first: measured cards by speed, then unmeasured ones by RTX series, newest first
 * (Trevor, 2026-12-06: "best graphics card is always the goal, at the price beneath what we have
 * designated as max"). Equal cards keep their order, so the cheaper stays first.
 */
export function fasterFirst(a: string, b: string): number {
	const sa = cardSpeed(a);
	const sb = cardSpeed(b);
	if (sa !== null && sb !== null) return sb - sa;
	if (sa !== null || sb !== null) return sa === null ? 1 : -1;
	return gpuSeries(b) - gpuSeries(a);
}

/** The clock speed taken for a processor whose offer does not list one: our own middle value. */
const TYPICAL_GHZ = 3;

/**
 * A rough measure of the processor a rental gets: the cores it is lent times the processor's
 * clock speed, or 0 when the offer does not say how many cores. Everything after separation is
 * processor work (Opus, loudness, beats, melody), and a rental is lent a share of its machine's
 * processor, so machines differ a lot: with the steps as they were, every file of one song was
 * done 32 s after its stems on 13.4 cores of a Xeon E5-2680 v4, 36 s on 4.3 cores of a Xeon
 * W-2155 and 10 to 13 s on 9.6 cores of a Core i7-12700KF (measured 2026-12-11,
 * docs/rented-gpu.md, "The steps after separation"). Clock speed is the only speed an offer
 * lists; it understates newer processors, so this orders machines and predicts no times.
 */
export function processorPower(offer: Pick<GpuOffer, 'cpuCores' | 'cpuGhz'>): number {
	return (offer.cpuCores ?? 0) * (offer.cpuGhz ?? TYPICAL_GHZ);
}

/** The price cap used when looking up what each card costs, whatever the host's own cap. */
export const CARD_PRICE_CAP = 5;

/**
 * Searches for the card list's "From" prices: one per RTX series, so each search's cheapest
 * offers cover every card in it. Machines must otherwise fit (disk, speed, hosts to avoid), in
 * the host's countries when they picked any.
 */
export function cardPriceSearches(settings: RentedGpuSettings): GpuOfferFilter[] {
	const series = [...new Set(WORKER_PROFILE.cards.map((card) => card.series))];
	return series.map((n) => ({
		...offerFilter({
			...settings,
			tier: CUSTOM_TIER,
			maxDollarsPerHour: CARD_PRICE_CAP,
			gpus: WORKER_PROFILE.cards.filter((card) => card.series === n).map((card) => card.name),
			onlyCountries: settings.countries.length > 0
		}),
		limit: CARD_PRICE_ROWS
	}));
}

/** The lowest hourly cost (storage included) for each card among these offers. */
export function lowestByCard(offers: readonly GpuOffer[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const offer of offers) {
		const cost = Math.round(hourlyCost(offer) * 1000) / 1000;
		if (!(offer.gpu in out) || cost < out[offer.gpu]) out[offer.gpu] = cost;
	}
	return out;
}

/**
 * The tier's preferred machines and hosts from the profile, then the machines the host's
 * rentals found quick (src/lib/core/prep/gpu-history.ts), and the hosts they found to skip.
 */
export function preferences(settings: Pick<RentedGpuSettings, 'tier'>, learnedMachines: readonly string[] = [], learnedAvoid: readonly string[] = []): MachinePreferences {
	const tier = gpuTier(settings);
	return {
		machines: [...new Set([...tier.preferredMachines, ...learnedMachines])],
		hosts: tier.preferredHosts,
		avoidHosts: learnedAvoid
	};
}

/**
 * The searches to run: everything that fits, and the preferred machines and hosts on their own,
 * which skip the data price cap (docs/vast-host-study.md: "preferred machines are exempt").
 */
/**
 * Rows asked for when a start searches offers. Every row counts against the provider's daily
 * search allowance (Vast.ai: 20,000 rows a day, 2026-12-04). Every rule a machine must meet is in
 * the search itself (cards, price, memory, reliability, line speed, CUDA, disk, cores, data price,
 * hosts never rented, and the host's countries first), so the cheapest 16 are all usable; one
 * start rents 3 or 4 plus a few replacements from them (our own choice; it was 64).
 */
export const START_SEARCH_ROWS = 16;
/** Rows for the preferred hosts' machines, which are few. */
export const PREFERRED_HOST_ROWS = 6;
/** Fewer offers than this in the host's countries also searches everywhere, unless only those countries are allowed. */
export const ENOUGH_OFFERS = 8;
/** Rows for each RTX series when showing today's card prices. */
export const CARD_PRICE_ROWS = 32;

export function offerSearches(settings: RentedGpuSettings, prefs: MachinePreferences): GpuOfferFilter[] {
	const base = offerFilter(settings);
	base.avoidHosts = [...new Set([...(base.avoidHosts ?? []), ...prefs.avoidHosts])];
	// The host's countries come first, so they are searched first (`widerSearch` adds the rest).
	const general = { ...base, ...(settings.countries.length ? { countries: settings.countries } : {}), limit: START_SEARCH_ROWS };
	const searches = [general];
	if (prefs.machines.length) searches.push({ ...base, maxDataInDollarsPerGb: undefined, onlyMachines: [...prefs.machines], limit: prefs.machines.length });
	if (prefs.hosts.length) searches.push({ ...base, maxDataInDollarsPerGb: undefined, onlyHosts: [...prefs.hosts], limit: PREFERRED_HOST_ROWS });
	return searches;
}

/** The same search in every country, when the host's countries had too few offers and others are allowed. */
export function widerSearch(settings: Pick<RentedGpuSettings, 'countries' | 'onlyCountries'>, general: GpuOfferFilter, found: number): GpuOfferFilter | null {
	if (settings.onlyCountries || !settings.countries.length || found >= ENOUGH_OFFERS) return null;
	const wider = { ...general };
	delete wider.countries;
	return wider;
}

/** Whether one offer passes; providers filter too, but their filters are not trusted blindly. */
export function offerFits(offer: GpuOffer, filter: GpuOfferFilter): boolean {
	return (
		hourlyCost(offer, filter.diskGb) <= filter.maxDollarsPerHour &&
		offer.gpuRamGb >= filter.minGpuRamGb &&
		offer.reliability >= filter.minReliability &&
		offer.downMbps >= filter.minMbps &&
		offer.upMbps >= filter.minMbps &&
		offer.cuda >= filter.minCuda &&
		(!filter.gpus?.length || filter.gpus.includes(offer.gpu)) &&
		(!filter.countries?.length || inCountries(offer, filter.countries)) &&
		!filter.excludeGpus?.includes(offer.gpu) &&
		(offer.hostId === undefined || !filter.avoidHosts?.includes(offer.hostId)) &&
		(filter.maxDataInDollarsPerGb === undefined || offer.uploadDollarsPerGb <= filter.maxDataInDollarsPerGb) &&
		(!filter.minCpuCores || offer.cpuCores === undefined || offer.cpuCores >= filter.minCpuCores)
	);
}

/**
 * The offers to rent, best first, each once: the preferred machines in their order (Trevor,
 * 2026-12-04: "attempt with these" before going elsewhere), then other machines of the preferred
 * hosts in theirs, then machines in the host's countries, then the rest; within those two the
 * fastest card first (fasterFirst), and among equal cards the stronger processor (processorPower;
 * Trevor, 2026-12-11: "Order by processor seems smart as well", to get every file of a song done
 * sooner). Among machines equal in both, the cheapest night comes first, counting a 40-song
 * night's data at each machine's own prices, then the more reliable. Preferred machines and hosts
 * may cost more for data than the cap.
 */
export function rankOffers(offers: readonly GpuOffer[], settings: RentedGpuSettings, prefs: MachinePreferences = preferences(settings)): GpuOffer[] {
	const filter = offerFilter(settings);
	filter.avoidHosts = [...(filter.avoidHosts ?? []), ...prefs.avoidHosts];
	const exempt = { ...filter, maxDataInDollarsPerGb: undefined };
	const data = songDataGb(240);
	const night = (offer: GpuOffer) =>
		hourlyCost(offer) * 3 + 40 * (data.up * offer.uploadDollarsPerGb + data.down * offer.downloadDollarsPerGb);
	const machineRank = (offer: GpuOffer) => (offer.machineId === undefined ? -1 : prefs.machines.indexOf(offer.machineId));
	const hostRank = (offer: GpuOffer) => (offer.hostId === undefined ? -1 : prefs.hosts.indexOf(offer.hostId));
	const unique = [...new Map(offers.map((offer) => [offer.id, offer])).values()];
	const fitting = unique.filter((offer) => offerFits(offer, machineRank(offer) >= 0 || hostRank(offer) >= 0 ? exempt : filter));
	fitting.sort((a, b) => night(a) - night(b) || b.reliability - a.reliability);
	const first = fitting.filter((offer) => machineRank(offer) >= 0).sort((a, b) => machineRank(a) - machineRank(b));
	const hosts = fitting.filter((offer) => !first.includes(offer) && hostRank(offer) >= 0).sort((a, b) => hostRank(a) - hostRank(b));
	const rest = fitting.filter((offer) => !first.includes(offer) && !hosts.includes(offer));
	// Within the price, the fastest card first, then the stronger processor (a stable sort keeps
	// the cheapest first among equals).
	rest.sort((a, b) => fasterFirst(a.gpu, b.gpu) || processorPower(b) - processorPower(a));
	const home = settings.countries.length ? rest.filter((offer) => inCountries(offer, settings.countries)) : rest;
	return [...first, ...hosts, ...home, ...rest.filter((offer) => !home.includes(offer))];
}

/**
 * How many machines to race now: the profile's number, and one more once the start has gone on
 * past `raceExtraAfterSeconds` with none ready (docs/vast-host-study.md: over 60 s for 12% of starts
 * racing 3, against 6% racing 4), but never more than the host's `raceMachines` setting. Our own
 * choice: the setting is the most machines at once, so a host who picks 1 never pays for a second.
 */
export function raceSize(setting: number, race: number, extraAfterSeconds: number, startedAt: number, now: number): number {
	return Math.min(setting, now - startedAt >= extraAfterSeconds * 1000 ? race + 1 : race);
}

/** What a starting worker's health says: keep it, drop it, or wait. Workers before checks are ready. */
export function workerReadiness(health: unknown): 'ready' | 'failed' | 'pending' {
	const ready = (health as { ready?: unknown } | null)?.ready;
	if (ready === 'failed') return 'failed';
	if (ready === 'pending') return 'pending';
	return 'ready';
}

/**
 * Whether a machine that is still starting has had its chance: Vast.ai does not bill while an
 * image loads (docs.vast.ai/guides/instances/manage-instances), so a slow one is simply dropped
 * for the next offer (worker/profile.json, machine.startDeadlineSeconds).
 */
export function pastStartDeadline(clock: Pick<MachineClock, 'startedAt' | 'readyAt'>, now: number, deadlineSeconds: number): boolean {
	return clock.readyAt === undefined && now - clock.startedAt >= deadlineSeconds * 1000;
}

/** Whether an offer's place ("Texas, US", "US") is in the country; every offer is in ''. */
/** Whether an offer is in one of these countries. */
export function inCountries(offer: Pick<GpuOffer, 'place'>, countries: readonly string[]): boolean {
	return countries.some((country) => inCountry(offer, country));
}

export function inCountry(offer: Pick<GpuOffer, 'place'>, country: string): boolean {
	if (!country) return true;
	const code = offer.place.split(',').at(-1)?.trim().toUpperCase();
	return code === country.toUpperCase();
}

// ---------------------------------------------------------------------------------------------
// Time and money.

/** One machine's run, for adding up tonight's spending. Times in ms. */
export interface MachineRun {
	startedAt: number;
	endedAt?: number;
	dollarsPerHour: number;
	/** Data bought so far, in dollars. */
	dataDollars?: number;
}

/** "Tonight" is the last 12 hours: a party never runs longer, and the next one starts fresh. */
export const NIGHT_MS = 12 * 60 * 60 * 1000;

export function runCost(run: MachineRun, now: number): number {
	const end = run.endedAt ?? now;
	const hours = Math.max(0, end - run.startedAt) / 3_600_000;
	return hours * run.dollarsPerHour + (run.dataDollars ?? 0);
}

export function spentTonight(runs: readonly MachineRun[], now: number): number {
	return runs.filter((run) => (run.endedAt ?? now) > now - NIGHT_MS).reduce((sum, run) => sum + runCost(run, now), 0);
}

/** Why no machine works while a stop holds (relay/src/machines.ts MachinesStored.held): song prep leaves its songs waiting instead of failing them. */
export const HELD_ROUTE = 'held';

export type StopReason =
	| 'max-hours'
	| 'idle'
	| 'budget'
	| 'start-timeout'
	| 'host'
	| 'closing'
	| 'failed'
	| 'leftover'
	| 'signed-out';

export interface MachineClock {
	/** When the machine was rented. */
	startedAt: number;
	/** When it last finished a song; the start time when it has done none. */
	lastJobAt: number;
	/** When the worker first answered; unset while it is still starting. */
	readyAt?: number;
	busy: boolean;
}

/** How long a machine may take to start before it is given up: the image download and model. */
export const START_TIMEOUT_MS = 15 * 60 * 1000;

/** The room's failsafe: the reason to stop the machine now, or null to keep it. */
export function failsafe(
	clock: MachineClock,
	settings: RentedGpuSettings,
	spent: number,
	now: number
): StopReason | null {
	if (spent >= settings.nightBudget) return 'budget';
	if (now - clock.startedAt >= settings.maxHours * 3_600_000) return 'max-hours';
	if (clock.readyAt === undefined) return now - clock.startedAt >= START_TIMEOUT_MS ? 'start-timeout' : null;
	if (!clock.busy && now - clock.lastJobAt >= settings.idleMinutes * 60_000) return 'idle';
	return null;
}

/** Why a machine may not be started now, or null when it may. */
export function cannotStart(settings: RentedGpuSettings, spent: number, hasKey: boolean): 'no-key' | 'budget' | null {
	if (!hasKey) return 'no-key';
	if (spent >= settings.nightBudget) return 'budget';
	return null;
}

/**
 * The machine's own limits, in seconds. Each comes a little after the room's, so the room
 * normally stops the machine first and the machine's own clocks only matter when the room
 * cannot reach it. The hard stop also covers a start that never finishes.
 */
export function workerTimers(settings: RentedGpuSettings): { maxSeconds: number; idleSeconds: number; hardStopSeconds: number } {
	const maxSeconds = Math.round(settings.maxHours * 3600) + 300;
	return {
		maxSeconds,
		idleSeconds: Math.round(settings.idleMinutes * 60) + 300,
		hardStopSeconds: maxSeconds + START_TIMEOUT_MS / 1000
	};
}

/** The engine in the worker bundle: audio.cpp's CUDA build (.github/workflows/worker-bundle.yml). */
export const WORKER_ENGINE = `${WORKER_HOME}/tools/audio.cpp-cuda/audiocpp_cli`;

/** The worker's command line after `songbird-processor gpu-worker`. */
export function workerArgs(settings: RentedGpuSettings, dir: string): string[] {
	const timers = workerTimers(settings);
	return [
		'--work', `${dir}/work`,
		'--models-dir', `${dir}/models`,
		'--backend', WORKER_PROFILE.engine.backend,
		'--engine', WORKER_ENGINE,
		'--tools-dir', `${WORKER_HOME}/tools`,
		'--lyrics-bin', `${WORKER_HOME}/songbird-lyrics`,
		'--songs-at-once', String(gpuTier(settings).songsAtOnce),
		'--downloads-at-once', String(WORKER_PROFILE.worker.downloadsAtOnce),
		'--youtube-check', WORKER_PROFILE.worker.youtubeCheck,
		...(WORKER_PROFILE.worker.textModel ? ['--text-model', WORKER_PROFILE.worker.textModel] : []),
		'--max-seconds', String(timers.maxSeconds),
		'--idle-seconds', String(timers.idleSeconds)
	];
}

// ---------------------------------------------------------------------------------------------
// Which machine does a song.

export type MachinePhase = 'none' | 'starting' | 'ready' | 'failed';

/**
 * Where the next song goes: to the rented machine, wait for one to come up, or nowhere (turned
 * off, or no machine can be had). Songs are never prepared anywhere else (Trevor, 2026-12-04:
 * "we have moved to total rental").
 */
export function separationPlace(phase: MachinePhase, startBlocked: boolean): 'rented' | 'wait' | 'none' {
	if (phase === 'ready') return 'rented';
	if (phase === 'failed' || startBlocked) return 'none';
	return 'wait';
}

/** The labels of this install's machines start with this, so cleanup never touches another's. */
export function machineLabel(installId: string): string {
	return `songbird-${installId}`;
}

// ---------------------------------------------------------------------------------------------
// The admin card (src/lib/ui/RentedGpuPanel.svelte, approved mockup, Trevor 2026-12-04).

/** Why a machine could not be had, as a code the admin screen words. */
export const GPU_PROBLEMS = ['no-key', 'key-refused', 'budget', 'no-offer', 'no-worker', 'start-failed', 'unreachable', 'keychain', 'provider', 'search-limit'] as const;
export type GpuProblem = (typeof GPU_PROBLEMS)[number];

/**
 * The provider refused for too many requests (HTTP 429). Vast.ai also answers 429 with "Daily
 * search row quota exhausted" once an account has searched too many offers in a day (relay log,
 * 2026-12-04); trying again soon cannot help, so it is its own problem.
 */
export function isRateLimited(error: unknown): boolean {
	return typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 429;
}

export function isGpuProblem(value: unknown): value is GpuProblem {
	return typeof value === 'string' && (GPU_PROBLEMS as readonly string[]).includes(value);
}

/** What `GET /api/gpu` answers (relay/src/gpu.ts). The key itself is never in it. */
export interface RentedGpuStatus {
	settings: RentedGpuSettings;
	providers: { id: string; name: string; keyPage: string; creditPage: string }[];
	keySaved: boolean;
	/** Whose account the saved key opens, from the last check; unset until one answers. */
	account?: GpuAccount & { checkedAt: number };
	phase: MachinePhase;
	/** `dollarsPerHour` includes the disk; data prices are the machine's own, per GB. */
	machine?: {
		/** The provider's id, for Replace on its row. */
		id: string;
		gpu?: string;
		hardware?: MachineHardware;
		place?: string;
		dollarsPerHour: number;
		downloadDollarsPerGb: number;
		uploadDollarsPerGb: number;
		startedAt: number;
		readyAt?: number;
		songs: number;
	};
	spentTonight: number;
	lastStop?: { reason: StopReason; at: number };
	problem?: { code: GpuProblem; detail?: string; at: number };
	/** The latest start's summary and console (src/lib/core/prep/rental-log.ts). */
	rental?: RentalStatus;
}

/** The limits the card has + and - buttons for. */
export type GpuLimit = 'maxDollarsPerHour' | 'nightBudget' | 'maxHours' | 'idleMinutes' | 'raceMachines';

/** Step sizes are our own choice: small enough to matter, few enough taps to reach the defaults. */
const GPU_STEPS: Record<GpuLimit, { step: number; min: number; max: number }> = {
	maxDollarsPerHour: {
		step: 0.05,
		min: 0.05,
		max: LIMITS.maxDollarsPerHour[1]
	},
	nightBudget: { step: 0.5, min: 0.5, max: LIMITS.nightBudget[1] },
	maxHours: { step: 0.5, min: 0.5, max: LIMITS.maxHours[1] },
	idleMinutes: {
		step: 5,
		min: LIMITS.idleMinutes[0],
		max: LIMITS.idleMinutes[1]
	},
	raceMachines: { step: 1, min: LIMITS.raceMachines[0], max: LIMITS.raceMachines[1] }
};

/** One tap of + or - on a limit: onto the next step, within the allowed range. */
export function stepGpuLimit(limit: GpuLimit, value: number, direction: -1 | 1): number {
	const { step, min, max } = GPU_STEPS[limit];
	const next = Math.round(Math.round(value / step) + direction) * step;
	return Math.min(max, Math.max(min, Math.round(next * 100) / 100));
}

/** What the card's status box shows. */
export type GpuCardState = 'starting' | 'running' | 'budget-used' | 'not-running';

export function gpuCardState(status: Pick<RentedGpuStatus, 'settings' | 'phase' | 'spentTonight'>): GpuCardState {
	if (status.phase === 'starting') return 'starting';
	if (status.phase === 'ready') return 'running';
	if (status.spentTonight >= status.settings.nightBudget) return 'budget-used';
	return 'not-running';
}

/** How much of tonight's budget is spent, 0 to 1, for the meter. */
export function budgetShare(spent: number, budget: number): number {
	return budget > 0 ? Math.min(1, Math.max(0, spent / budget)) : 1;
}

// ---------------------------------------------------------------------------------------------
// Signing in (approved mockup, Trevor 2026-12-04: "sign into vast.ai from the app, so it isn't
// attached to a single account"). Rental sites give apps no sign-in of their own (Vast.ai: every
// request needs an API key, docs.vast.ai/api-reference/authentication), so each host signs in on
// the site, makes a key, and pastes it; Songbird checks whose account it opens.

/** How signing in went: `format` and `refused` mean the key is wrong, the others that it may be fine. */
/**
 * How signing in went. `unreachable`: the provider could not be reached; `provider`: it answered
 * with an error other than refusing the key; `failed`: something else went wrong in Songbird.
 */
export type SignInResult = 'ok' | 'format' | 'refused' | 'unreachable' | 'provider' | 'failed' | 'keychain';

/** Sorts an error from asking the provider about a key, for the sign-in answer. */
export function signInFailure(error: unknown): 'unreachable' | 'provider' | 'failed' {
	if (error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number') return 'provider';
	const name = error instanceof Error ? error.name : '';
	const message = error instanceof Error ? error.message : '';
	// fetch rejects with a TypeError when the network fails, and AbortSignal.timeout with a TimeoutError.
	if (name === 'TimeoutError' || (name === 'TypeError' && !/illegal invocation/i.test(message))) return 'unreachable';
	return 'failed';
}

/** A pasted key worth asking the site about: printable, no spaces, a sensible length. */
export function keyLooksRight(key: string): boolean {
	return /^[\x21-\x7e]{8,512}$/.test(key.trim());
}

/**
 * How often a saved key's account is asked again while the host screen follows it: the credit left
 * moves as machines run and when the host adds credit (Trevor, 2026-12-05: "i added credit but app
 * doesn't reflect new balance"), and a key deleted on the site shows up as signed out. One small
 * call a minute is our own choice.
 */
export const ACCOUNT_CHECK_MS = 60_000;
/** Asked for a fresh look (the GPU details open, the screen comes back into view): not more often than this. */
export const ACCOUNT_FRESH_MS = 10_000;

/** "tr••••@gmail.com": enough to tell accounts apart on a screen others may see. */
export function maskEmail(email: string): string {
	const at = email.lastIndexOf('@');
	if (at < 1) return email;
	const name = [...email.slice(0, at)];
	const shown = name.slice(0, Math.min(2, name.length - 1)).join('');
	return `${shown}${'•'.repeat(Math.max(2, Math.min(4, name.length - shown.length)))}${email.slice(at)}`;
}
