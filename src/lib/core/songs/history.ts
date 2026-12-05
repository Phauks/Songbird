/**
 * History as a playlist (Trevor, 2026-12-05: "History should be like a playlist, very
 * engageable, not the current unengageable list"). These rules turn the sessions the library
 * sends (LibraryView.nights, newest first) into what the History page shows: its counts, the
 * people who sang, the sessions for one person, and the songs sung most.
 */
import { normalizeName, sameSinger } from '../room/queue.ts';
import { songKey, type NightView, type SungView } from './library.ts';
import type { Song } from './songs.ts';

export interface HistoryStats {
	songs: number;
	sessions: number;
	singers: number;
}

/** A song in the Most sung list. */
export interface MostSung {
	song: Song;
	/** How many times it was sung. */
	times: number;
	/** Everyone who sang it, the most often first. */
	singers: string[];
	/** When it was last sung. */
	lastAt: number;
	/** Its best score, when any time it was sung was scored. */
	best?: number;
}

const sangIn = (entry: SungView, name: string) => entry.singers.some((singer) => sameSinger(singer, name));

/** Names counted case-blind, in the spelling first seen (the newest, as sessions come newest first), the most songs first (ties: first seen). */
function rankNames(names: Iterable<string>): string[] {
	const counts = new Map<string, { name: string; count: number; order: number }>();
	for (const raw of names) {
		const name = normalizeName(raw);
		if (!name) continue;
		const key = name.toLowerCase();
		const found = counts.get(key);
		if (found) found.count++;
		else counts.set(key, { name, count: 1, order: counts.size });
	}
	return [...counts.values()].sort((x, y) => y.count - x.count || x.order - y.order).map((item) => item.name);
}

/** Everyone who sang in these sessions, the most songs first. */
export function historySingers(nights: readonly NightView[]): string[] {
	return rankNames(nights.flatMap((night) => night.sung.flatMap((entry) => entry.singers)));
}

export function historyStats(nights: readonly NightView[]): HistoryStats {
	return {
		songs: nights.reduce((total, night) => total + night.sung.length, 0),
		sessions: nights.filter((night) => night.sung.length).length,
		singers: historySingers(nights).length
	};
}

/** The sessions with only the songs one person sang in (every song when `name` is null); empty sessions are left out. */
export function historySessions(nights: readonly NightView[], name: string | null): NightView[] {
	return nights
		.map((night) => (name === null ? night : { ...night, sung: night.sung.filter((entry) => sangIn(entry, name)) }))
		.filter((night) => night.sung.length > 0);
}

/**
 * Songs by how many times they were sung (one person's only, when `name` is given), the most
 * first; ties go to the one sung more recently.
 */
export function mostSung(nights: readonly NightView[], name: string | null = null): MostSung[] {
	const songs = new Map<string, { item: MostSung; names: string[] }>();
	for (const night of nights)
		for (const entry of night.sung) {
			if (name !== null && !sangIn(entry, name)) continue;
			const key = songKey(entry.song);
			let found = songs.get(key);
			if (!found) {
				found = { item: { song: entry.song, times: 0, singers: [], lastAt: entry.at }, names: [] };
				songs.set(key, found);
			}
			found.item.times++;
			found.names.push(...entry.singers);
			if (entry.at > found.item.lastAt) found.item.lastAt = entry.at;
			if (entry.score !== undefined && (found.item.best === undefined || entry.score > found.item.best)) found.item.best = entry.score;
		}
	return [...songs.values()]
		.map(({ item, names }) => ({ ...item, singers: rankNames(names) }))
		.sort((x, y) => y.times - x.times || y.lastAt - x.lastAt);
}

/** Queue one at random: any song in these sessions (one person's, when `name` is given), each song as likely as another. */
export function randomHistorySong(nights: readonly NightView[], name: string | null, random: () => number = Math.random): Song | null {
	const songs = mostSung(nights, name);
	if (!songs.length) return null;
	return songs[Math.min(songs.length - 1, Math.floor(random() * songs.length))].song;
}
