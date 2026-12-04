/**
 * Rules for separating songs on a rented GPU machine instead of this computer (optional and off
 * by default; Trevor, 2026-12-04: "would love to have it, even if never used"). Nothing here names
 * a provider: the provider is an adapter behind the `GpuRental` port (box/gpu-providers.ts), so it
 * can be removed or swapped without touching these rules (Trevor, 2026-12-04: "design port and
 * seams so it can easily be removed if deemed ineffective").
 *
 * The laptop talks to the machine directly over a locked link (songbird-processor `remote-keys`);
 * nothing goes through a relay (Trevor, 2026-12-04). Machines are stopped by several separate
 * failsafes (Trevor, 2026-12-04: "need failsafes ... to kill machines if they go for too long"):
 *
 * 1. this computer stops the machine at the host's time, idle and money limits (`failsafe`);
 * 2. the worker on the machine ends itself a little later on its own clocks, and its start
 *    script then deletes the machine, so it ends even if this computer is off (`workerTimers`);
 * 3. the start script also deletes the machine at a hard limit, whatever the worker does;
 * 4. Songbird deletes its machines when it closes, and any left over when it starts.
 */
import type { GpuAccount, GpuOffer, GpuOfferFilter } from '../ports.ts';

export interface RentedGpuSettings {
	/** Off unless the host turns it on. */
	on: boolean;
	/** Which adapter rents machines (box/gpu-providers.ts). */
	provider: string;
	/** Never rent a machine that costs more an hour than this, storage included. */
	maxDollarsPerHour: number;
	/** Stop, and start no more, once tonight's machines have cost this much. */
	nightBudget: number;
	/** Stop a machine after this many hours, busy or not. */
	maxHours: number;
	/** Stop a machine after this many minutes without a song. */
	idleMinutes: number;
	/** How long a song waits for a machine to start before this computer does it instead. */
	startWaitMinutes: number;
	minGpuRamGb: number;
	/** 0 to 1. */
	minReliability: number;
	/** When the machine fails or is not up in time, separate on this computer instead. */
	fallbackToLocal: boolean;
	/**
	 * Two-letter country code whose machines are picked first when any fits; '' for anywhere
	 * (Trevor, 2026-12-04: "prefer US based gpu when possible").
	 */
	preferCountry: string;
}

export const DEFAULT_RENTED_GPU_SETTINGS: RentedGpuSettings = {
	on: false,
	provider: 'vast',
	// Our own choice: about three times the cheapest RTX 3060 on Vast.ai on 2026-12-04 ($0.056 an
	// hour, its public offer search), so a few dozen machines stay in reach.
	maxDollarsPerHour: 0.25,
	nightBudget: 2,
	maxHours: 4,
	idleMinutes: 20,
	startWaitMinutes: 8,
	// HT-Demucs needs far less; 8 GB leaves room for a RoFormer model later (our own estimate).
	minGpuRamGb: 8,
	minReliability: 0.97,
	fallbackToLocal: true,
	preferCountry: 'US'
};

/** Limits on what the host may set, so a typo cannot rent a machine for a week. */
const LIMITS = {
	maxDollarsPerHour: [0.01, 5],
	nightBudget: [0.1, 100],
	maxHours: [0.25, 24],
	idleMinutes: [5, 240],
	startWaitMinutes: [1, 30],
	minGpuRamGb: [4, 96],
	minReliability: [0, 1]
} as const;

/** Changes the host sent, checked and clamped; null when nothing usable was sent. */
export function parseRentedGpuSettings(input: unknown): Partial<RentedGpuSettings> | null {
	if (!input || typeof input !== 'object') return null;
	const raw = input as Record<string, unknown>;
	const out: Partial<RentedGpuSettings> = {};
	if (typeof raw.on === 'boolean') out.on = raw.on;
	if (typeof raw.fallbackToLocal === 'boolean') out.fallbackToLocal = raw.fallbackToLocal;
	if (typeof raw.provider === 'string' && /^[a-z0-9-]{1,32}$/.test(raw.provider)) out.provider = raw.provider;
	if (typeof raw.preferCountry === 'string' && /^([A-Za-z]{2})?$/.test(raw.preferCountry)) out.preferCountry = raw.preferCountry.toUpperCase();
	for (const [key, [min, max]] of Object.entries(LIMITS) as [keyof typeof LIMITS, readonly [number, number]][]) {
		const value = raw[key];
		if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(max, Math.max(min, value));
	}
	return Object.keys(out).length ? out : null;
}

// ---------------------------------------------------------------------------------------------
// The worker and what it runs on.

/**
 * audio.cpp's own CUDA image (https://github.com/0xShug0/audio.cpp/blob/main/docs/docker.md),
 * pinned by digest. There is no image for the v0.9.7 release commit, so this is the first daily
 * build after it (2026-12-01, commit 5cfb72a); its packages are labelled with that build
 * (`WORKER_ENGINE_VERSION`), never as v0.9.7. Digest read from ghcr.io on 2026-12-04.
 */
export const WORKER_IMAGE =
	'ghcr.io/0xshug0/audio.cpp:full-cuda12-20261201-5cfb72a@sha256:5f438613fef68a68614144cae74648c951265655a7637425bb87d8b80fa6d956';
export const WORKER_ENGINE_VERSION = '5cfb72a-cuda12';
/** The image is built on CUDA 12.9.2 (its .devops/cuda.Dockerfile), so the driver must support it. */
export const WORKER_MIN_CUDA = 12.9;
export const WORKER_PORT = 8443;
/** The image (about 4 GB, our own estimate), the model and a few songs' work files. */
export const WORKER_DISK_GB = 20;
/** The worker program is songbird-processor for Linux, published with each release. */
export const WORKER_ASSET = 'songbird-processor-x86_64-unknown-linux-gnu';

export function workerAssetUrl(repo: string, appVersion: string): string {
	return `https://github.com/${repo}/releases/download/v${appVersion}/${WORKER_ASSET}`;
}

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

export function offerFilter(settings: RentedGpuSettings): GpuOfferFilter {
	return {
		maxDollarsPerHour: settings.maxDollarsPerHour,
		minGpuRamGb: settings.minGpuRamGb,
		minReliability: settings.minReliability,
		// Our own floor: at 100 Mbit/s, a 4-minute song's stems take about 13 s to come back.
		minMbps: 100,
		minCuda: WORKER_MIN_CUDA,
		diskGb: WORKER_DISK_GB
	};
}

/** Whether one offer passes; providers filter too, but their filters are not trusted blindly. */
export function offerFits(offer: GpuOffer, filter: GpuOfferFilter): boolean {
	return (
		hourlyCost(offer, filter.diskGb) <= filter.maxDollarsPerHour &&
		offer.gpuRamGb >= filter.minGpuRamGb &&
		offer.reliability >= filter.minReliability &&
		offer.downMbps >= filter.minMbps &&
		offer.upMbps >= filter.minMbps &&
		offer.cuda >= filter.minCuda
	);
}

/**
 * The offer to rent: the cheapest that fits, counting a 40-song night's data at the machine's
 * own data prices, then the more reliable. Machines in the preferred country come first when any
 * fits, and the rest only when none does. Null when none fits.
 */
export function pickOffer(offers: readonly GpuOffer[], settings: RentedGpuSettings): GpuOffer | null {
	const filter = offerFilter(settings);
	const data = songDataGb(240);
	const night = (offer: GpuOffer) =>
		hourlyCost(offer) * 3 + 40 * (data.up * offer.uploadDollarsPerGb + data.down * offer.downloadDollarsPerGb);
	const fitting = offers.filter((offer) => offerFits(offer, filter));
	fitting.sort((a, b) => night(a) - night(b) || b.reliability - a.reliability);
	return fitting.find((offer) => inCountry(offer, settings.preferCountry)) ?? fitting[0] ?? null;
}

/** Whether an offer's place ("Texas, US", "US") is in the country; every offer is in ''. */
export function inCountry(offer: Pick<GpuOffer, 'place'>, country: string): boolean {
	if (!country) return true;
	const code = (offer.place ?? '').split(',').at(-1)?.trim().toUpperCase();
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

/** Old runs are dropped once they no longer count for any night. */
export function keepRecentRuns(runs: readonly MachineRun[], now: number): MachineRun[] {
	return runs.filter((run) => (run.endedAt ?? now) > now - NIGHT_MS);
}

export type StopReason =
	| 'max-hours'
	| 'idle'
	| 'budget'
	| 'start-timeout'
	| 'turned-off'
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

/** This computer's failsafe: the reason to stop the machine now, or null to keep it. */
export function failsafe(
	clock: MachineClock,
	settings: RentedGpuSettings,
	spent: number,
	now: number
): StopReason | null {
	if (!settings.on) return 'turned-off';
	if (spent >= settings.nightBudget) return 'budget';
	if (now - clock.startedAt >= settings.maxHours * 3_600_000) return 'max-hours';
	if (clock.readyAt === undefined) return now - clock.startedAt >= START_TIMEOUT_MS ? 'start-timeout' : null;
	if (!clock.busy && now - clock.lastJobAt >= settings.idleMinutes * 60_000) return 'idle';
	return null;
}

/** Why a machine may not be started now, or null when it may. */
export function cannotStart(settings: RentedGpuSettings, spent: number, hasKey: boolean): 'off' | 'no-key' | 'budget' | null {
	if (!settings.on) return 'off';
	if (!hasKey) return 'no-key';
	if (spent >= settings.nightBudget) return 'budget';
	return null;
}

/**
 * The machine's own limits, in seconds. Each comes a little after this computer's, so this
 * computer normally stops the machine first and the machine's own clocks only matter when this
 * computer is off, asleep or offline. The hard stop also covers a start that never finishes.
 */
export function workerTimers(settings: RentedGpuSettings): { maxSeconds: number; idleSeconds: number; hardStopSeconds: number } {
	const maxSeconds = Math.round(settings.maxHours * 3600) + 300;
	return {
		maxSeconds,
		idleSeconds: Math.round(settings.idleMinutes * 60) + 300,
		hardStopSeconds: maxSeconds + START_TIMEOUT_MS / 1000
	};
}

/** The worker's command line after `songbird-processor gpu-worker`. */
export function workerArgs(settings: RentedGpuSettings, dir: string): string[] {
	const timers = workerTimers(settings);
	return [
		'--port', String(WORKER_PORT),
		'--work', `${dir}/work`,
		'--models-dir', `${dir}/models`,
		'--backend', 'cuda',
		'--engine-version', WORKER_ENGINE_VERSION,
		'--max-seconds', String(timers.maxSeconds),
		'--idle-seconds', String(timers.idleSeconds)
	];
}

// ---------------------------------------------------------------------------------------------
// Which machine does a song.

export type MachinePhase = 'none' | 'starting' | 'ready' | 'failed';

/**
 * Where the next song is separated: on the rented machine, on this computer, wait for the machine
 * to come up, or nowhere (rented only, and no machine can be had). `waitedMs` is how long this
 * song has already waited.
 */
export function separationPlace(
	settings: RentedGpuSettings,
	phase: MachinePhase,
	startBlocked: boolean,
	waitedMs: number
): 'rented' | 'local' | 'wait' | 'none' {
	if (!settings.on) return 'local';
	if (phase === 'ready') return 'rented';
	if (phase === 'failed' || startBlocked) return settings.fallbackToLocal ? 'local' : 'none';
	if (waitedMs < settings.startWaitMinutes * 60_000) return 'wait';
	return settings.fallbackToLocal ? 'local' : 'wait';
}

/** The labels of this install's machines start with this, so cleanup never touches another's. */
export function machineLabel(installId: string): string {
	return `songbird-${installId}`;
}

// ---------------------------------------------------------------------------------------------
// The admin card (src/lib/ui/RentedGpuPanel.svelte, approved mockup, Trevor 2026-12-04).

/** Why a machine could not be had, as a code the admin screen words. */
export type GpuProblem =
	| 'no-key'
	| 'key-refused'
	| 'budget'
	| 'no-offer'
	| 'no-worker'
	| 'start-failed'
	| 'unreachable'
	| 'keychain'
	| 'provider';

/** What `GET /api/gpu` answers (box/gpu-api.ts). The key itself is never in it. */
export interface RentedGpuStatus {
	settings: RentedGpuSettings;
	providers: { id: string; name: string; keyPage: string }[];
	keySaved: boolean;
	/** Whose account the saved key opens, from the last check; unset until one answers. */
	account?: GpuAccount & { checkedAt: number };
	phase: MachinePhase;
	/** `dollarsPerHour` includes the disk; data prices are the machine's own, per GB. */
	machine?: {
		gpu?: string;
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
}

/** The limits the card has + and - buttons for. */
export type GpuLimit = 'maxDollarsPerHour' | 'nightBudget' | 'maxHours' | 'idleMinutes';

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
	}
};

/** One tap of + or - on a limit: onto the next step, within the allowed range. */
export function stepGpuLimit(limit: GpuLimit, value: number, direction: -1 | 1): number {
	const { step, min, max } = GPU_STEPS[limit];
	const next = Math.round(Math.round(value / step) + direction) * step;
	return Math.min(max, Math.max(min, Math.round(next * 100) / 100));
}

/** What the card's status box shows. */
export type GpuCardState = 'off' | 'starting' | 'running' | 'budget-used' | 'not-running';

export function gpuCardState(status: Pick<RentedGpuStatus, 'settings' | 'phase' | 'spentTonight'>): GpuCardState {
	if (!status.settings.on) return 'off';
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
export type SignInResult = 'ok' | 'format' | 'refused' | 'unreachable' | 'keychain';

/** A pasted key worth asking the site about: printable, no spaces, a sensible length. */
export function keyLooksRight(key: string): boolean {
	return /^[\x21-\x7e]{8,512}$/.test(key.trim());
}

/** How often a saved key is checked again, so a key deleted on the site shows up as signed out. */
export const ACCOUNT_CHECK_MS = 10 * 60_000;

/** "tr••••@gmail.com": enough to tell accounts apart on a screen others may see. */
export function maskEmail(email: string): string {
	const at = email.lastIndexOf('@');
	if (at < 1) return email;
	const name = [...email.slice(0, at)];
	const shown = name.slice(0, Math.min(2, name.length - 1)).join('');
	return `${shown}${'•'.repeat(Math.max(2, Math.min(4, name.length - shown.length)))}${email.slice(at)}`;
}
