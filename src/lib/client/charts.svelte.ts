// Charts and listen counts on this device (approved "Charts and listen counts" mockup, Trevor
// 2026-12-04: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-charts). The relay answers
// /api/browse/chart and /api/browse/listens (relay/src/charts.ts). Each device picks its own
// chart, starting on its region (src/lib/core/songs/charts.ts chartForLanguage).
import { CHARTS, chartForLanguage, isChart, type Chart, type ChartId, type Listens } from '#lib/core/songs/charts.ts';
import type { Song } from '#lib/core/songs/songs.ts';
import { language } from '#lib/client/language.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

const STORAGE_KEY = 'SONGBIRD_CHART';

function stored(): string | null {
	try {
		return globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
	} catch {
		return null;
	}
}

async function getJson<T>(path: string): Promise<T | null> {
	try {
		const response = await fetch(path);
		if (!response.ok) return null;
		return (await response.json()) as T;
	} catch {
		return null;
	}
}

/** Charts fetched this visit. A failed one is tried again next time. */
const charts = new Map<ChartId, Promise<Chart | null>>();

export function loadChart(id: ChartId): Promise<Chart | null> {
	let chart = charts.get(id);
	if (!chart) {
		// An odd answer counts as none, so a screen never trips over it.
		chart = getJson<Chart>(`/api/browse/chart?id=${encodeURIComponent(id)}`).then((found) => (found && Array.isArray(found.songs) ? found : null));
		charts.set(id, chart);
		void chart.then((found) => found ?? charts.delete(id));
	}
	return chart;
}

/** A song's listen counts, null when ListenBrainz has none. `undefined` when it could not be asked. */
export async function loadListens(song: Pick<Song, 'isrc' | 'title' | 'artist'>): Promise<Listens | null | undefined> {
	const params = new URLSearchParams({ title: song.title, artist: song.artist });
	if (song.isrc) params.set('isrc', song.isrc);
	const answer = await getJson<{ listens: Listens | null }>(`/api/browse/listens?${params}`);
	return answer ? answer.listens : undefined;
}

/** A chart's name in this screen's language: "Worldwide" or the country's own name here. */
export function chartName(id: ChartId): string {
	if (id === 'world') return m.chart_world();
	try {
		return new Intl.DisplayNames([language()], { type: 'region' }).of(id) ?? id;
	} catch {
		return id;
	}
}

/** Every chart for the picker: Worldwide first, then countries by name in this language. */
export function chartChoices(): { id: ChartId; name: string }[] {
	const [world, ...countries] = CHARTS;
	const named = countries.map((id) => ({ id, name: chartName(id) }));
	named.sort((a, b) => a.name.localeCompare(b.name, language()));
	return [{ id: world, name: chartName(world) }, ...named];
}

class ChartPick {
	id = $state<ChartId>('world');

	constructor() {
		const saved = stored();
		this.id = isChart(saved) ? saved : chartForLanguage(globalThis.navigator?.language);
	}

	pick(id: ChartId) {
		if (!isChart(id)) return;
		this.id = id;
		try {
			globalThis.localStorage?.setItem(STORAGE_KEY, id);
		} catch {
			// Storage blocked: the pick lasts until the page closes.
		}
	}
}

export const chartPick = new ChartPick();
