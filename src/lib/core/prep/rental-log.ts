/**
 * The rented GPU's start-up, as the host follows it: a short summary and a console of what
 * happened, line by line. From the "Rented GPU start-up progress" mockup
 * (https://claude.ai/artifact/Tv72Mk5FCAb2ssiUDKwRu9), after Trevor asked for more than
 * "Starting · RTX 4060 Ti ..." (2026-12-04) and then for "a console you can scroll" in place of
 * items in rows (2026-12-04, approved 23:37 UTC).
 *
 * The room keeps the events (relay/src/machines.ts); the words are the screen's
 * (src/lib/client/gpu-words.ts), so a log line is a code and its values, never English.
 */
import type { StartStep } from './machine-report.ts';
import { downloadShare } from './machine-report.ts';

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
	| 'stopped';

export type RentalEvent =
	| { at: number; code: 'search'; price: number; countries: string[] }
	| { at: number; code: 'found'; count: number }
	| { at: number; code: 'none-found' }
	| { at: number; code: 'rented'; machine: string; gpu: string; place: string; price: number }
	| { at: number; code: 'rent-failed'; gpu: string; place: string }
	| { at: number; code: 'hello'; machine: string; gpu: string; freeGb?: number }
	| { at: number; code: 'step'; machine: string; gpu: string; step: StartStep; percent?: number }
	| { at: number; code: 'dropped'; machine: string; gpu: string; why: DropReason; cost: number }
	| { at: number; code: 'ready'; machine: string; gpu: string; seconds: number };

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

/** Lines kept: enough for a few starts in a row. */
export const MAX_EVENTS = 80;

export function addEvent(events: readonly RentalEvent[], event: RentalEvent): RentalEvent[] {
	return [...events, event].slice(-MAX_EVENTS);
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

/** The usual time from renting to ready, from what was learned: the median, or null. */
export function usualReadySeconds(readySeconds: readonly number[]): number | null {
	if (!readySeconds.length) return null;
	const sorted = [...readySeconds].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** `1:07` from milliseconds: minutes and seconds since the start. */
export function startClock(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
