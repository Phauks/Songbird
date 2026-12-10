// Discover's song lists on this device (approved Discover mockup, Trevor 2026-12-05:
// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-discover). The relay answers
// /api/browse/playlists, genres, playlist and genre (relay/src/discover.ts); a country's chart
// comes from charts.svelte.ts and opens as a list too.
import type { ListKind, ListTile, SongList } from '#lib/core/songs/discover.ts';
import { loadChart, chartName } from '#lib/client/charts.svelte.ts';
import { squareFlagOf } from '#lib/client/flags.ts';
import { colorsFor } from '#lib/core/songs/catalog.ts';
import { SUGGEST_COUNTS } from '#lib/core/suggest/messages.ts';

async function getJson<T>(path: string): Promise<T | null> {
	try {
		const response = await fetch(path);
		if (!response.ok) return null;
		return (await response.json()) as T;
	} catch {
		return null;
	}
}

/** Answers fetched this visit, by path. A failed one is tried again next time. */
const kept = new Map<string, Promise<unknown>>();

function once<T>(path: string, check: (value: T) => boolean): Promise<T | null> {
	let answer = kept.get(path) as Promise<T | null> | undefined;
	if (!answer) {
		// An odd answer counts as none, so a screen never trips over it.
		answer = getJson<T>(path).then((found) => (found && check(found) ? found : null));
		kept.set(path, answer);
		void answer.then((found) => found ?? kept.delete(path));
	}
	return answer;
}

export function loadTiles(kind: 'playlists' | 'genres'): Promise<ListTile[] | null> {
	return once<ListTile[]>(`/api/browse/${kind}`, Array.isArray);
}

/** An open list. A chart is the same shape: its name in this language, its songs and length. */
export async function loadList(kind: ListKind, id: string): Promise<SongList | null> {
	if (kind === 'chart') {
		const chart = await loadChart(id);
		if (!chart) return null;
		const duration = chart.songs.reduce((sum, song) => sum + song.duration, 0);
		const list: SongList = { kind: 'chart', id, title: chartName(id), colors: colorsFor(`chart:${id}`), count: chart.songs.length, songs: chart.songs, duration };
		// A country's chart shows its flag as its picture (Trevor, 2026-12-05).
		const flag = squareFlagOf(id);
		if (flag) list.picture = flag;
		return list;
	}
	return once<SongList>(`/api/browse/${kind}?id=${encodeURIComponent(id)}`, (found) => Array.isArray(found.songs));
}

/**
 * Whose suggestions Discover shows on the host screen (a singer's name, or '' for everyone) and how
 * many songs per list it asks for. One ask for the screen: Discover's short list and its Show more
 * page are both on the page and share the room's one answer.
 */
export const suggestFor = $state({ name: '', count: SUGGEST_COUNTS.step as number });
