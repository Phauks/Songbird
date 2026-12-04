/**
 * Device check (Trevor, 2026-12-04): one screen, on the laptop, a Songbird Box and a phone, that
 * shows what the device has, what Songbird can do on it and how long things take. It is built
 * from modules: each check is a `DeviceCheck`, and adding one is a new file plus one line in
 * `ALL_CHECKS` (checks/index.ts). The screen draws any check from its verdict and fact codes, so
 * it never needs to know a check by name. ("Diagnostics" is the Help export, diagnostics.ts.)
 *
 * Pure TypeScript. The device side is the `DeviceProbe` port (ports.ts): the room server answers
 * it on a laptop or Box, the phone app's Rust commands on a phone.
 */
import type { DeviceProbe } from '../ports.ts';

/** Where Songbird is running. */
export type Platform = 'desktop' | 'box' | 'android' | 'ios';

/** Which part of the screen a check belongs to. */
export type CheckArea = 'hardware' | 'song-prep' | 'stage' | 'mics-guests' | 'speed-test';

/**
 * How long a check takes: `instant` under a second, `quick` under a minute (run together by
 * "Run quick checks"), `long` minutes or money (each says so first and can be stopped).
 */
export type CheckCost = 'instant' | 'quick' | 'long';

/**
 * What a check found. `cloud`: works here only through a cloud helper. `not-here`: this kind of
 * device cannot do it. `not-set-up`: it could, once the host sets something up.
 */
export type Verdict = 'ready' | 'slow' | 'cloud' | 'not-here' | 'not-set-up' | 'failed';

/** One fact for the screen: a code it words (messages/en.json) and a value, never a sentence. */
export interface CheckFact {
	code: string;
	value: number | string | boolean;
	unit?: 's' | 'ms' | 'bytes' | 'percent' | 'fps' | 'cores' | 'x';
}

export interface CheckResult {
	id: string;
	verdict: Verdict;
	facts: CheckFact[];
	/** When the check finished, ms since 1970. */
	at: number;
}

export interface CheckContext {
	platform: Platform;
	probe: DeviceProbe;
	signal: AbortSignal;
}

/** One module. `run` returns the verdict and facts; throwing makes the verdict `failed`. */
export interface DeviceCheck {
	id: string;
	area: CheckArea;
	cost: CheckCost;
	/** Platforms it can run on; on any other the screen shows `not-here` without running it. */
	runsOn: readonly Platform[];
	run(context: CheckContext): Promise<Omit<CheckResult, 'id' | 'at'>>;
}

/** What the room server tells the Device check screen (box/device-check-api.ts). */
export interface DeviceCheckStatus {
	platform: Platform;
	/** The checks this device can run, in order. */
	checks: { id: string; area: CheckArea; cost: CheckCost }[];
	/** The latest result of each check, saved between runs. */
	results: CheckResult[];
	/** The run going on now: how far it goes, and the check it is on. */
	running: { upTo: CheckCost; current: string | null } | null;
}

/** The checks that can run on this platform, in their listed order. */
export function checksFor(platform: Platform, checks: readonly DeviceCheck[]): DeviceCheck[] {
	return checks.filter((check) => check.runsOn.includes(platform));
}

const COST_ORDER: Record<CheckCost, number> = { instant: 0, quick: 1, long: 2 };

/**
 * Runs checks one at a time (they share the processor, so running them together would skew the
 * times), up to the given cost. A check for another platform gives `not-here`; one that throws
 * gives `failed` with its message; a stop gives `failed` for the rest. `onResult` hears each as it
 * finishes, so the screen fills in row by row.
 */
export async function runChecks(
	checks: readonly DeviceCheck[],
	context: CheckContext,
	options: { upTo?: CheckCost; now?: () => number; onResult?: (result: CheckResult) => void } = {}
): Promise<CheckResult[]> {
	const upTo = COST_ORDER[options.upTo ?? 'quick'];
	const now = options.now ?? Date.now;
	const results: CheckResult[] = [];
	for (const check of checks) {
		if (COST_ORDER[check.cost] > upTo) continue;
		let result: CheckResult;
		if (!check.runsOn.includes(context.platform)) {
			result = { id: check.id, verdict: 'not-here', facts: [], at: now() };
		} else if (context.signal.aborted) {
			result = { id: check.id, verdict: 'failed', facts: [{ code: 'stopped', value: true }], at: now() };
		} else {
			try {
				result = { id: check.id, ...(await check.run(context)), at: now() };
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				result = { id: check.id, verdict: 'failed', facts: [{ code: 'error', value: message.slice(0, 300) }], at: now() };
			}
		}
		results.push(result);
		options.onResult?.(result);
	}
	return results;
}

const VERDICTS: readonly Verdict[] = ['ready', 'slow', 'cloud', 'not-here', 'not-set-up', 'failed'];

/** Reads saved results back (`<data>/device-check.json`); anything odd is dropped, not trusted. */
export function parseResults(value: unknown): CheckResult[] {
	if (!Array.isArray(value)) return [];
	const out: CheckResult[] = [];
	for (const entry of value) {
		if (typeof entry !== 'object' || entry === null) continue;
		const r = entry as Record<string, unknown>;
		if (typeof r.id !== 'string' || !VERDICTS.includes(r.verdict as Verdict) || typeof r.at !== 'number' || !Array.isArray(r.facts)) continue;
		const facts = r.facts.filter(
			(f): f is CheckFact =>
				typeof f === 'object' && f !== null && typeof (f as CheckFact).code === 'string' && ['number', 'string', 'boolean'].includes(typeof (f as CheckFact).value)
		);
		out.push({
			id: r.id,
			verdict: r.verdict as Verdict,
			facts,
			at: r.at
		});
	}
	return out;
}
