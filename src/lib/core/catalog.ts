/**
 * Catalogue helpers: turning a Deezer track into a Song, and chaining catalogues so one that
 * fails hands over to the next. Catalogue search uses Deezer's public API, which needs no key
 * (Trevor, 2026-12-03: "skip spotify"; https://developers.deezer.com/api/search).
 */
import type { CatalogProvider } from './ports.ts';
import type { Song } from './songs.ts';

/** Placeholder art colours, picked from the song id so a song always gets the same pair. */
const PALETTE: readonly [string, string][] = [
	['#ff4f9a', '#5b2bff'],
	['#ffb347', '#ff4f6d'],
	['#3ad1c6', '#2b5bff'],
	['#c86bff', '#ff6b9e'],
	['#ffd166', '#ef476f'],
	['#ff5e3a', '#7a1fff'],
	['#7bffb0', '#1f8fff'],
	['#9bb7ff', '#3d2bff']
];

export function colorsFor(id: string): [string, string] {
	let hash = 0;
	for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
	const [a, b] = PALETTE[hash % PALETTE.length];
	return [a, b];
}

/** Reads one track from Deezer's API; anything missing or odd gives null. */
export function songFromDeezer(value: unknown): Song | null {
	if (typeof value !== 'object' || value === null) return null;
	const track = value as Record<string, unknown>;
	const artist = track.artist as Record<string, unknown> | undefined;
	const album = track.album as Record<string, unknown> | undefined;
	if (
		(typeof track.id !== 'number' && typeof track.id !== 'string') ||
		typeof track.title !== 'string' ||
		!track.title ||
		typeof artist?.name !== 'string' ||
		typeof track.duration !== 'number' ||
		!(track.duration > 0 && track.duration < 3600)
	)
		return null;
	const id = `deezer:${track.id}`;
	const song: Song = {
		id,
		title: track.title.slice(0, 200),
		artist: artist.name.slice(0, 200),
		duration: track.duration,
		colors: colorsFor(id)
	};
	if (typeof track.isrc === 'string' && /^[A-Z0-9]{12}$/i.test(track.isrc)) song.isrc = track.isrc.toUpperCase();
	if (typeof album?.title === 'string') song.album = album.title;
	if (typeof album?.cover_medium === 'string' && album.cover_medium.startsWith('https://')) song.art = album.cover_medium;
	return song;
}

/**
 * A catalogue that asks each provider in order and uses the first one that answers. An empty
 * answer counts as an answer; only a failure (network down, service changed) moves on.
 */
export function firstWorking(providers: readonly CatalogProvider[]): CatalogProvider {
	async function attempt<T>(run: (provider: CatalogProvider) => Promise<T>): Promise<T> {
		let lastError: unknown = new Error('No catalogue available.');
		for (const provider of providers) {
			try {
				return await run(provider);
			} catch (error) {
				lastError = error;
			}
		}
		throw lastError;
	}
	return {
		id: providers.map((provider) => provider.id).join('+'),
		name: providers[0]?.name ?? 'Songs',
		search: (query) => attempt((provider) => provider.search(query)),
		get: (id) => attempt((provider) => provider.get(id))
	};
}

/** Keeps the first of songs with the same title and artist, so one recording is not listed three times. */
export function dedupeSongs(songs: readonly Song[]): Song[] {
	const seen = new Set<string>();
	return songs.filter((song) => {
		const key = `${song.artist}\u0000${song.title}`.toLowerCase();
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}
