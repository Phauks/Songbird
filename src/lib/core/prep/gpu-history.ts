/**
 * What this computer learned from its own rentals, so the next night starts on a machine that was
 * quick and skips a host that failed (thread "Find what makes Vast hosts fast", 2026-12-04:
 * machines repeated their own start-up in all 7 re-rents, and no offer field predicted it; a host
 * YouTube refused stayed refused). The rules here are pure; relay/src/machines.ts stores them.
 *
 * - A machine whose worker was ready within GOOD_READY_SECONDS is tried after the profile's
 *   preferred ones, quickest first, for LEARNED_DAYS.
 * - A host whose machine failed, did not start in time or was refused by YouTube is skipped for
 *   the profile's `machine.avoidHostDays` (7 in the host study's advice).
 *
 * The two thresholds are our own choice: 90 s is about the median start plus model fetch racing
 * one machine in the study, and 30 days lets a machine that changed hands drop off.
 */

export const GOOD_READY_SECONDS = 90;
export const LEARNED_DAYS = 30;
/** Most entries kept of each kind; the oldest go first. */
const KEEP = 200;
const DAY_MS = 86_400_000;

export interface GpuHistory {
	/** Machine id to its latest time from renting to a ready worker. */
	machines: Record<string, { readySeconds: number; at: number }>;
	/** Host id to its latest failure. */
	hosts: Record<string, { failedAt: number; why: string }>;
}

export const emptyHistory = (): GpuHistory => ({ machines: {}, hosts: {} });

const isId = (id: string) => /^[0-9A-Za-z_-]{1,32}$/.test(id);
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A stored history, keeping only well-formed entries; empty when it cannot be read. */
export function parseGpuHistory(input: unknown): GpuHistory {
	const out = emptyHistory();
	const o = (input ?? {}) as Partial<Record<keyof GpuHistory, Record<string, Record<string, unknown>>>>;
	for (const [id, m] of Object.entries(o.machines ?? {})) {
		if (isId(id) && isTime(m?.readySeconds) && isTime(m?.at)) out.machines[id] = { readySeconds: m.readySeconds, at: m.at };
	}
	for (const [id, h] of Object.entries(o.hosts ?? {})) {
		if (isId(id) && isTime(h?.failedAt)) out.hosts[id] = { failedAt: h.failedAt, why: typeof h.why === 'string' ? h.why.slice(0, 200) : '' };
	}
	return out;
}

/** Keep the newest KEEP of a record, by a time in each entry. */
function newest<T>(record: Record<string, T>, time: (entry: T) => number): Record<string, T> {
	const entries = Object.entries(record).sort((a, b) => time(b[1]) - time(a[1]));
	return Object.fromEntries(entries.slice(0, KEEP));
}

/** A machine's worker was ready this many seconds after it was rented. */
export function recordReady(history: GpuHistory, machineId: string | undefined, readySeconds: number, now: number): GpuHistory {
	if (!machineId || !isId(machineId)) return history;
	return { ...history, machines: newest({ ...history.machines, [machineId]: { readySeconds, at: now } }, (m) => m.at) };
}

/** A host's machine failed, started too slowly, or was refused by YouTube. */
export function recordFailure(history: GpuHistory, hostId: string | undefined, why: string, now: number): GpuHistory {
	if (!hostId || !isId(hostId)) return history;
	return { ...history, hosts: newest({ ...history.hosts, [hostId]: { failedAt: now, why: why.slice(0, 200) } }, (h) => h.failedAt) };
}

/** Hosts to skip now. */
export function hostsToAvoid(history: GpuHistory, now: number, days: number): string[] {
	return Object.entries(history.hosts)
		.filter(([, h]) => now - h.failedAt < days * DAY_MS)
		.map(([id]) => id);
}

/** Machines that were ready quickly lately, quickest first. */
export function quickMachines(history: GpuHistory, now: number): string[] {
	return Object.entries(history.machines)
		.filter(([, m]) => m.readySeconds <= GOOD_READY_SECONDS && now - m.at < LEARNED_DAYS * DAY_MS)
		.sort((a, b) => a[1].readySeconds - b[1].readySeconds)
		.map(([id]) => id);
}
