/**
 * History as one long list (Trevor, 2026-12-09: History as one long playlist list, split by
 * date; 2026-12-05: "History should be like a playlist, very engageable, not the current
 * unengageable list"). These rules turn the sessions the library sends (LibraryView.nights) into
 * what the History page shows: every sung song, newest first, under the day it was sung; the
 * people who sang; and the songs sung most.
 */
import { normalizeName, sameSinger } from '../room/queue.ts';
import { songKey, type NightView, type SungView } from './library.ts';
import type { Song } from './songs.ts';

/** The songs sung on one day, newest first. */
export interface HistoryDay {
	/** The day's key, as `dayOf` names it. */
	day: string;
	/** When the day's newest song was sung, for the heading. */
	at: number;
	sung: SungView[];
}

/** A song in the Most sung list. */
export interface MostSung {
	song: Song;
	/** How many times it was sung. */
	times: number;
	/** When it was last sung. */
	lastAt: number;
	/** Its best score, when any time it was sung was scored. */
	best?: number;
}

const sangIn = (entry: SungView, name: string) => entry.singers.some((singer) => sameSinger(singer, name));

/** Every sung song (one person's only, when `name` is given), in no promised order. */
function sungBy(nights: readonly NightView[], name: string | null): SungView[] {
	const sung = nights.flatMap((night) => night.sung);
	return name === null ? sung : sung.filter((entry) => sangIn(entry, name));
}

/**
 * Every sung song under its day, newest day first (one person's only, when `name` is given).
 * `dayOf` names the day a time falls on in the screen's own time zone (the rules stay free of
 * the device's clock), so a session that runs past midnight shows under two days.
 */
export function historyByDay(nights: readonly NightView[], dayOf: (at: number) => string, name: string | null = null): HistoryDay[] {
	const days: HistoryDay[] = [];
	for (const entry of sungBy(nights, name).sort((x, y) => y.at - x.at)) {
		const day = dayOf(entry.at);
		const last = days.at(-1);
		if (last && last.day === day) last.sung.push(entry);
		else days.push({ day, at: entry.at, sung: [entry] });
	}
	return days;
}

/** How many songs these sessions hold. */
export function historyCount(nights: readonly NightView[]): number {
	return nights.reduce((total, night) => total + night.sung.length, 0);
}

/**
 * Everyone who sang in these sessions, the most songs first (ties: first seen). Names count
 * once whatever their case, in the spelling first seen, which is the newest as sessions come
 * newest first.
 */
export function historySingers(nights: readonly NightView[]): string[] {
	const counts = new Map<string, { name: string; count: number; order: number }>();
	for (const night of nights)
		for (const entry of night.sung)
			for (const raw of entry.singers) {
				const name = normalizeName(raw);
				if (!name) continue;
				const found = counts.get(name.toLowerCase());
				if (found) found.count++;
				else counts.set(name.toLowerCase(), { name, count: 1, order: counts.size });
			}
	return [...counts.values()].sort((x, y) => y.count - x.count || x.order - y.order).map((item) => item.name);
}

/**
 * Songs by how many times they were sung (one person's only, when `name` is given), the most
 * first; ties go to the one sung more recently.
 */
export function mostSung(nights: readonly NightView[], name: string | null = null): MostSung[] {
	const songs = new Map<string, MostSung>();
	for (const entry of sungBy(nights, name)) {
		const key = songKey(entry.song);
		let found = songs.get(key);
		if (!found) {
			found = { song: entry.song, times: 0, lastAt: entry.at };
			songs.set(key, found);
		}
		found.times++;
		if (entry.at > found.lastAt) found.lastAt = entry.at;
		if (entry.score !== undefined && (found.best === undefined || entry.score > found.best)) found.best = entry.score;
	}
	return [...songs.values()].sort((x, y) => y.times - x.times || y.lastAt - x.lastAt);
}
