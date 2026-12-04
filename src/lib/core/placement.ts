/**
 * Where each job runs, in order of preference (Trevor, 2026-12-04: "this should totally work
 * without cloudflare ... build both, duplicate areas where things can run? with preference for
 * certain locations?").
 *
 * Every job that could run somewhere other than this computer keeps a local way behind the same
 * port. The host puts the places in order and can switch any of them off; Songbird uses the first
 * place that is switched on, is set up on this computer, and works, then falls back down the list.
 * With every place for guests joining switched off, guests join on the Wi-Fi only, as before.
 *
 * Pure TypeScript: box/placement-api.ts keeps the settings in <data>/placement.json, and
 * box/server.ts builds each job's adapters in this order.
 */

/** The jobs whose place can be chosen. */
export type Job = 'remote' | 'separation';

/** Every place each job knows about, in the default order. */
export const PLACES = {
	/** Guests joining from outside the Wi-Fi (RemoteAccess). */
	remote: ['relay', 'named-tunnel', 'quick-tunnel'],
	/** Splitting a recording into stems (StemSeparator). */
	separation: ['local', 'remote-gpu']
} as const;

export type Place<J extends Job = Job> = (typeof PLACES)[J][number];

export interface PlaceChoice<J extends Job = Job> {
	id: Place<J>;
	on: boolean;
}

export type PlacementSettings = { [J in Job]: PlaceChoice<J>[] };

/**
 * Defaults: guests join through the Songbird relay, then the host's own named tunnel, then a Quick
 * Tunnel. Stems are made on this computer; a rented GPU sends the song's audio out, so it is off
 * until the host turns it on (CLAUDE.md: audio is processed locally by default).
 */
export const DEFAULT_PLACEMENT: PlacementSettings = {
	remote: [
		{ id: 'relay', on: true },
		{ id: 'named-tunnel', on: true },
		{ id: 'quick-tunnel', on: true }
	],
	separation: [
		{ id: 'local', on: true },
		{ id: 'remote-gpu', on: false }
	]
};

const JOBS = Object.keys(PLACES) as Job[];

function isPlace<J extends Job>(job: J, id: unknown): id is Place<J> {
	return (PLACES[job] as readonly unknown[]).includes(id);
}

/**
 * Checks one job's list from the host: every entry a known place with an on switch, no place
 * twice. Places left out keep their default switch and go after the ones given, so an older
 * screen that does not know a newer place never removes it. Anything odd refuses the list.
 */
function parseJob<J extends Job>(job: J, value: unknown): PlaceChoice<J>[] | null {
	if (!Array.isArray(value) || value.length > PLACES[job].length) return null;
	const out: PlaceChoice<J>[] = [];
	for (const entry of value) {
		if (typeof entry !== 'object' || entry === null) return null;
		const { id, on } = entry as Record<string, unknown>;
		if (!isPlace(job, id) || typeof on !== 'boolean' || out.some((choice) => choice.id === id)) return null;
		out.push({ id, on });
	}
	for (const missing of DEFAULT_PLACEMENT[job] as PlaceChoice<J>[]) {
		if (!out.some((choice) => choice.id === missing.id)) out.push({ ...missing });
	}
	return out;
}

/** Checks a change from the host. Jobs left out are not changed; a bad list refuses the change. */
export function parsePlacement(value: unknown): Partial<PlacementSettings> | null {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<PlacementSettings> = {};
	for (const job of JOBS) {
		if (!(job in input)) continue;
		const list = parseJob(job, input[job]);
		if (!list) return null;
		(out as Record<Job, PlaceChoice[]>)[job] = list;
	}
	return out;
}

/** Settings read back from disk: a damaged job falls back to its default, the rest are kept. */
export function loadPlacement(value: unknown): PlacementSettings {
	const out = structuredClone(DEFAULT_PLACEMENT);
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
	for (const job of JOBS) {
		const list = parseJob(job, (value as Record<string, unknown>)[job]);
		if (list) (out as Record<Job, PlaceChoice[]>)[job] = list;
	}
	return out;
}

/**
 * The places to try for a job, in the host's order: switched on, and set up on this computer
 * (`ready`, for example a named tunnel only once its token is saved).
 */
export function placesToTry<J extends Job>(settings: PlacementSettings, job: J, ready: (place: Place<J>) => boolean): Place<J>[] {
	return (settings[job] as PlaceChoice<J>[]).filter((choice) => choice.on && ready(choice.id)).map((choice) => choice.id);
}

/** Moves a place one step up (-1) or down (+1) in a job's list; at either end nothing changes. */
export function movePlace<J extends Job>(settings: PlacementSettings, job: J, id: Place<J>, step: -1 | 1): PlacementSettings {
	const list = [...(settings[job] as PlaceChoice<J>[])];
	const from = list.findIndex((choice) => choice.id === id);
	const to = from + step;
	if (from < 0 || to < 0 || to >= list.length) return settings;
	[list[from], list[to]] = [list[to], list[from]];
	return { ...settings, [job]: list };
}

/** Switches one place on or off. */
export function switchPlace<J extends Job>(settings: PlacementSettings, job: J, id: Place<J>, on: boolean): PlacementSettings {
	const list = (settings[job] as PlaceChoice<J>[]).map((choice) => (choice.id === id ? { ...choice, on } : choice));
	return { ...settings, [job]: list };
}

/**
 * Runs `attempt` on each place in turn and returns the first that works, with its place.
 * `onSkip` hears why a place was passed over, except the last, whose error is thrown.
 */
export async function firstPlaceThatWorks<P, T>(
	places: readonly P[],
	attempt: (place: P) => Promise<T>,
	onSkip: (place: P, error: unknown) => void = () => {}
): Promise<{ place: P; result: T }> {
	let lastError: unknown = new Error('Nothing is switched on for this.');
	for (const [index, place] of places.entries()) {
		try {
			return { place, result: await attempt(place) };
		} catch (error) {
			lastError = error;
			if (index < places.length - 1) onSkip(place, error);
		}
	}
	throw lastError;
}
