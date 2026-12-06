import { dedupeSongs, rankDeezerSearch, songFromDeezer } from '../../src/lib/core/songs/catalog.ts';
import type { CatalogProvider } from '../../src/lib/core/ports.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';

const API = 'https://api.deezer.com';

/**
 * CatalogProvider using Deezer's public API, which needs no key or sign-in
 * (https://developers.deezer.com/api). An empty search shows Deezer's current chart.
 * Runs in the relay, so phones never call Deezer themselves.
 */
export class DeezerCatalog implements CatalogProvider {
	readonly id = 'deezer';
	readonly name = 'Deezer';
	#chart: { at: number; songs: Song[] } | null = null;

	async search(query: string): Promise<Song[]> {
		const text = query.trim();
		if (!text) return this.#popular();
		const data = (await get(`/search?q=${encodeURIComponent(text)}&limit=30`)) as { data?: unknown };
		// Most likely song first, by title match then Deezer's popularity (rankDeezerSearch).
		return rankDeezerSearch(text, Array.isArray(data?.data) ? data.data : []);
	}

	/** A song by its Deezer id, or by ISRC as `isrc:<code>` (Deezer's `/track/isrc:<code>`, no sign-in). */
	async get(id: string): Promise<Song | undefined> {
		const match = /^deezer:(\d+)$/.exec(id);
		const isrc = /^isrc:([A-Z0-9]{12})$/i.exec(id);
		if (!match && !isrc) return undefined;
		return songFromDeezer(await get(match ? `/track/${match[1]}` : `/track/isrc:${isrc![1].toUpperCase()}`)) ?? undefined;
	}

	/** The chart changes slowly, so it is kept for ten minutes. */
	async #popular(): Promise<Song[]> {
		if (this.#chart && Date.now() - this.#chart.at < 10 * 60_000) return this.#chart.songs;
		const list = songs(await get('/chart/0/tracks?limit=30'));
		this.#chart = { at: Date.now(), songs: list };
		return list;
	}
}

async function get(path: string): Promise<unknown> {
	const response = await fetch(API + path, { signal: AbortSignal.timeout(6000) });
	if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
	const data = (await response.json()) as { error?: { message?: string } };
	if (data && typeof data === 'object' && 'error' in data) throw new Error(`Deezer: ${data.error?.message ?? 'error'}`);
	return data;
}

function songs(data: unknown): Song[] {
	const list = (data as { data?: unknown[] })?.data;
	return Array.isArray(list) ? dedupeSongs(list.map(songFromDeezer).filter((song): song is Song => song !== null)) : [];
}
