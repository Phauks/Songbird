/**
 * The rented GPU's start-up, as the host follows it: a short summary and a console of what
 * happened, line by line. From the "Rented GPU start-up progress" mockup
 * (https://claude.ai/artifact/Tv72Mk5FCAb2ssiUDKwRu9), after Trevor asked for more than
 * "Starting · RTX 4060 Ti ..." (2026-12-04) and then for "a console you can scroll" in place of
 * items in rows (2026-12-04, approved 23:37 UTC).
 *
 * The room keeps the events (relay/src/machines.ts); the words are the screen's
 * (src/lib/client/gpu-words.ts), so a log line is a code and its values, never English.
 *
 * The console keeps going once a machine is ready: songs it prepares, a machine that stops
 * answering and the stop itself (Trevor, 2026-12-05: "keep the console open to show the activity
 * it is doing while working ... some benefit diagnostically").
 */
import type { HelloGpu, MachineSystem, StartStep } from './machine-report.ts';
import { downloadShare } from './machine-report.ts';
import type { PrepStep } from './prep.ts';
import type { StopReason } from './rented-gpu.ts';
import type { ProblemCode } from '../errors/problems.ts';

/** Why a starting machine was let go. */
export type DropReason =
	| 'no-hello'
	| 'no-gpu'
	| 'wrong-gpu'
	| 'small-gpu'
	| 'gpu-busy'
	| 'too-slow'
	| 'checks-failed'
	| 'machine-failed'
	| 'lost-race'
	| 'stopped'
	/** The host let this one machine go from the console. */
	| 'host';

export type RentalEvent =
	| { at: number; code: 'search'; price: number; countries: string[] }
	| { at: number; code: 'found'; count: number }
	| { at: number; code: 'none-found' }
	| { at: number; code: 'rented'; machine: string; gpu: string; place: string; price: number; hardware?: MachineHardware; specs?: OfferSpecs }
	| { at: number; code: 'rent-failed'; gpu: string; place: string }
	| { at: number; code: 'hello'; machine: string; gpu: string; freeGb?: number; gpus?: HelloGpu[]; system?: MachineSystem }
	| { at: number; code: 'step'; machine: string; gpu: string; step: StartStep; percent?: number }
	| { at: number; code: 'dropped'; machine: string; gpu: string; why: DropReason; cost: number }
	| { at: number; code: 'ready'; machine: string; gpu: string; seconds: number }
	| { at: number; code: 'check'; machine: string; gpu: string; check: string; seconds: number; ok: boolean }
	| WorkLine;

/**
 * The machine as the rental listing describes it, in the provider's own field names and units
 * (for Vast.ai: cpu_name, cpu_ram in MB, disk_bw in MB/s and so on), for the exported console.
 * Trevor (2026-12-05): "a snapshot of the hardware of the device, not just the name of the device,
 * but also cpu, ram, etc."
 */
export type OfferSpecs = Record<string, string | number | boolean>;

/**
 * A machine's network and processor as its listing gives them, shown on its row in the console
 * (Trevor, 2026-12-12: "showcase ... the upload/download speeds of the devices, cpu count, ram
 * count"). They are what the provider lists, not a test of ours.
 */
export interface MachineHardware {
	downMbps: number;
	upMbps: number;
	/** Processor cores the rental gets. */
	cores?: number;
	/** Memory the rental gets, in GB. */
	ramGb?: number;
}

/** The hardware of an offer, for its row; speeds the provider does not give are left at 0. */
export function offerHardware(offer: { downMbps: number; upMbps: number; cpuCores?: number; ramGb?: number }): MachineHardware {
	return {
		downMbps: Math.round(offer.downMbps),
		upMbps: Math.round(offer.upMbps),
		...(offer.cpuCores ? { cores: Math.round(offer.cpuCores * 10) / 10 } : {}),
		...(offer.ramGb ? { ramGb: Math.round(offer.ramGb) } : {})
	};
}

/** Why song prep moved its songs to another machine. */
export type SwapReason = 'no-answer' | 'youtube' | 'stalled' | 'host';

/** What the machine at work does, as song prep tells it (relay/src/prep.ts). */
export type WorkActivity =
	| {
			code: 'song';
			title: string;
			step: PrepStep;
			problem?: ProblemCode;
			/**
			 * When ready: the worker's seconds for each task (download, separate, opus, lyrics and so on),
			 * each part of the separation (separatePrepare, separateLead, separateRest, separateStore) and
			 * how busy its GPU was (gpuBusyPercent, gpuPeakMb), and the song's length.
			 */
			timings?: Record<string, number>;
			seconds?: number;
	  }
	| { code: 'no-answer'; times: number }
	| { code: 'swap'; why: SwapReason }
	| { code: 'stopped'; reason: StopReason; cost: number };

/** A work line names the machine at work, when there is one. */
export type WorkLine = WorkActivity & { at: number; machine?: string; gpu?: string };

/** A start-up check or download a worker finished (processor/src/worker.rs `/health`). */
export interface CheckDone {
	check: string;
	/** Seconds from the worker's start. */
	seconds: number;
	ok: boolean;
}

/**
 * The checks and downloads a worker's `/health` says are finished and not yet in `logged`, in the
 * order they finished, for one console line each (Trevor, 2026-12-05: "can we get more verbose
 * logs to assist in this?"). `checks` are the start-up checks, `later` the downloads that are not
 * (the word-timing models), and `check_seconds` when each finished.
 */
export function newChecks(health: unknown, logged: readonly string[]): CheckDone[] {
	if (!health || typeof health !== 'object') return [];
	const h = health as { checks?: unknown; later?: unknown; check_seconds?: unknown };
	const seconds = (h.check_seconds && typeof h.check_seconds === 'object' ? h.check_seconds : {}) as Record<string, unknown>;
	const done: CheckDone[] = [];
	for (const list of [h.checks, h.later]) {
		if (!list || typeof list !== 'object') continue;
		for (const [check, value] of Object.entries(list as Record<string, unknown>)) {
			const at = seconds[check];
			if (typeof value !== 'string' || value === 'pending' || logged.includes(check) || typeof at !== 'number') continue;
			done.push({ check, seconds: Math.round(at * 10) / 10, ok: value === 'ok' });
		}
	}
	return done.sort((a, b) => a.seconds - b.seconds);
}

/** Lines that say something went wrong; the console opens for them. */
export function badEvent(event: RentalEvent): boolean {
	switch (event.code) {
		case 'dropped':
			return event.why !== 'lost-race' && event.why !== 'stopped' && event.why !== 'host';
		case 'check':
			return !event.ok;
		case 'rent-failed':
		case 'none-found':
		case 'no-answer':
		case 'swap':
			return true;
		case 'song':
			return event.step === 'failed';
		case 'stopped':
			return event.reason === 'failed' || event.reason === 'start-timeout' || event.reason === 'budget';
		default:
			return false;
	}
}

/** One starting machine, as the summary shows it. */
export interface RentalMachine {
	id: string;
	gpu: string;
	place: string;
	dollarsPerHour: number;
	startedAt: number;
	stage: StartStage;
	index: number;
	percent?: number;
	hardware?: MachineHardware;
}

/** What the room tells the host about the latest start (part of `GET /api/gpu`). */
export interface RentalStatus {
	/** When the start began, by the room's clock, and the room's clock now. */
	since: number;
	now: number;
	machines: RentalMachine[];
	/** The usual seconds from renting to ready, from what was learned; null before any. */
	usualSeconds: number | null;
	/** Dollars spent on this start's machines so far. */
	cost: number;
	events: RentalEvent[];
}

/**
 * Lines kept with the room's machines: a start and a good stretch of songs (each song is a few
 * lines). Past this, the oldest page of lines moves to the room's archive, one storage value a
 * page, so the exported console has every line of the room (Trevor, 2026-12-05: "I want to be
 * able to export it for our analysis", then "why not just everything??"). Each page is far under
 * the 2 MB a Durable Object value may hold, and the room deletes it all when it ends
 * (https://developers.cloudflare.com/durable-objects/platform/limits/). The sizes are our own choice.
 */
export const MAX_EVENTS = 400;
export const ARCHIVE_PAGE = 200;
/** Lines the status sends for the console on screen; the export has them all. */
export const CONSOLE_LINES = 200;

/** Adds a line; when the kept lines are full, the oldest page comes back to be archived. */
export function addEvent(events: readonly RentalEvent[], event: RentalEvent): { events: RentalEvent[]; archived: RentalEvent[] | null } {
	const all = [...events, event];
	if (all.length <= MAX_EVENTS) return { events: all, archived: null };
	return { events: all.slice(ARCHIVE_PAGE), archived: all.slice(0, ARCHIVE_PAGE) };
}

/** The events of the latest start: from its search on. */
export function latestStart(events: readonly RentalEvent[]): RentalEvent[] {
	for (let i = events.length - 1; i >= 0; i--) if (events[i]!.code === 'search') return events.slice(i);
	return [...events];
}

/**
 * The download reports every 2 s; the console gets a line only when it passes a quarter, so the
 * summary shows the live percent and the console stays readable (our own choice).
 */
export function downloadLine(before: number | undefined, after: number | undefined): boolean {
	if (after === undefined) return before === undefined;
	const band = (share: number) => Math.floor(share * 4);
	return before === undefined || band(after / 100) > band(before / 100);
}

/** The six steps the summary counts, the last being Ready. */
export const START_STAGES = ['rented', 'machine', 'bundle', 'setup', 'checks', 'ready'] as const;
export type StartStage = (typeof START_STAGES)[number];

/** Where one starting machine is: its stage (1 to 6) and, while downloading, how far. */
export function startStage(machine: { hello?: { at: number }; step?: { name: StartStep; bytes?: number; total?: number }; readyAt?: number }): {
	stage: StartStage;
	index: number;
	percent?: number;
} {
	const at = (stage: StartStage, percent?: number) => ({ stage, index: START_STAGES.indexOf(stage) + 1, ...(percent === undefined ? {} : { percent }) });
	if (machine.readyAt !== undefined) return at('ready');
	const step = machine.step?.name;
	if (step === 'worker') return at('checks');
	if (step === 'tools' || step === 'models') return at('setup');
	if (step === 'bundle') {
		const share = downloadShare(machine.step ?? {});
		return at('bundle', share === null ? undefined : Math.round(share * 100));
	}
	return at(machine.hello ? 'bundle' : 'machine');
}

/** The machine closest to ready: furthest stage, then furthest download. */
export function leading<T extends { index: number; percent?: number }>(machines: readonly T[]): T | null {
	let best: T | null = null;
	for (const m of machines) if (!best || m.index > best.index || (m.index === best.index && (m.percent ?? 0) > (best.percent ?? 0))) best = m;
	return best;
}

/** One row of the console's Machines list (approved mockup, Trevor 2026-12-12: "looks good."). */
export interface MachineRow {
	id: string;
	gpu: string;
	place: string;
	dollarsPerHour: number;
	hardware?: MachineHardware;
	/** `gone`: let go during this start; kept, faded, so its console lines still have a name. */
	state: 'starting' | 'working' | 'gone';
	stage?: StartStage;
	index?: number;
	percent?: number;
}

/**
 * The Machines list: the machine at work, then while a start runs every machine it rented, in
 * the order rented, those let go included (https://claude.ai/artifact/TgyPuXHuDHn9c4neemf9KN).
 * Pass `working` only when a machine is at work: while starting, the status names a candidate.
 */
export function machineRows(
	rental: Pick<RentalStatus, 'machines' | 'events'> | null | undefined,
	working: { id: string; gpu?: string; place?: string; dollarsPerHour: number; hardware?: MachineHardware } | null | undefined
): MachineRow[] {
	const rows: MachineRow[] = [];
	if (working) rows.push({ id: working.id, gpu: working.gpu ?? '', place: working.place ?? '', dollarsPerHour: working.dollarsPerHour, ...(working.hardware ? { hardware: working.hardware } : {}), state: 'working' });
	const starting = rental?.machines ?? [];
	if (!starting.length) return rows;
	const startRow = (m: RentalMachine): MachineRow => ({ ...m, state: 'starting' });
	const listed = new Set(rows.map((row) => row.id));
	for (const event of rental?.events ?? []) {
		if (event.code !== 'rented' || listed.has(event.machine)) continue;
		listed.add(event.machine);
		const now = starting.find((m) => m.id === event.machine);
		rows.push(
			now
				? startRow(now)
				: { id: event.machine, gpu: event.gpu, place: event.place, dollarsPerHour: event.price, ...(event.hardware ? { hardware: event.hardware } : {}), state: 'gone' }
		);
	}
	for (const m of starting) if (!listed.has(m.id)) rows.push(startRow(m));
	return rows;
}

/** The usual time from renting to ready, from what was learned: the median, or null. */
export function usualReadySeconds(readySeconds: readonly number[]): number | null {
	if (!readySeconds.length) return null;
	const sorted = [...readySeconds].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** `1:07` from milliseconds since the start; `1:02:07` past an hour. */
export function startClock(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	const two = (n: number) => String(n).padStart(2, '0');
	if (seconds < 3600) return `${Math.floor(seconds / 60)}:${two(seconds % 60)}`;
	return `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}
