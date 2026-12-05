/**
 * Swaps Deezer tracks that no longer play for the same song in a release that does
 * (src/lib/core/songs/playable.ts). Each swap is one Deezer search, kept in this worker for six
 * hours (our own choice: takedowns change rarely), so a playlist's swaps cost nothing on the next
 * visit.
 */
import { isUnplayable, pickReplacement, replacementSearches } from '../../src/lib/core/songs/playable.ts';

const API = 'https://api.deezer.com';
const KEEP_MS = 6 * 60 * 60 * 1000;

type Fetcher = (path: string) => Promise<unknown>;

async function deezer(path: string): Promise<unknown> {
	const response = await fetch(API + path, { signal: AbortSignal.timeout(6000) });
	if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
	return response.json();
}

const kept = new Map<string, { at: number; track: unknown }>();

/** The playable stand-in for one track, or null when there is none. A failed search finds none. */
export async function replacementFor(track: unknown, get: Fetcher = deezer): Promise<unknown> {
	const searches = replacementSearches(track);
	if (!searches.length) return null;
	const key = String((track as { id?: unknown }).id);
	const hit = kept.get(key);
	if (hit && Date.now() - hit.at < KEEP_MS) return hit.track;
	try {
		let found = null;
		for (const query of searches) {
			found = pickReplacement(track, await get(`/search?q=${encodeURIComponent(query)}&limit=25`));
			if (found) break;
		}
		kept.set(key, { at: Date.now(), track: found });
		return found;
	} catch {
		return null;
	}
}

/** The tracks with each one that no longer plays swapped, or left out when nothing fits. */
export async function playableTracks(tracks: readonly unknown[], get: Fetcher = deezer): Promise<unknown[]> {
	const swapped = await Promise.all(tracks.map((track) => (isUnplayable(track) ? replacementFor(track, get) : track)));
	return swapped.filter((track) => track !== null);
}

/** A Deezer answer holding `{ tracks: { data } }` (a playlist) or `{ data }` (a chart), made playable. */
export async function withPlayableTracks<T>(answer: T, get: Fetcher = deezer): Promise<T> {
	const value = answer as { tracks?: { data?: unknown }; data?: unknown };
	if (Array.isArray(value?.tracks?.data)) return { ...value, tracks: { ...value.tracks, data: await playableTracks(value.tracks.data, get) } } as T;
	if (Array.isArray(value?.data)) return { ...value, data: await playableTracks(value.data, get) } as T;
	return answer;
}

/** One Deezer track by its API path, or its playable stand-in when Deezer has taken it down. */
export async function playableTrack(path: string, get: Fetcher = deezer): Promise<unknown> {
	const track = await get(path);
	if (!isUnplayable(track)) return track;
	const swap = (await replacementFor(track, get)) as { id?: unknown } | null;
	return typeof swap?.id === 'number' ? get(`/track/${swap.id}`) : track;
}

/** Forgets every kept swap; for tests. */
export function forgetSwaps(): void {
	kept.clear();
}
