/**
 * King of the stage (party game): the top scorer holds a crown until someone beats them on any
 * song (party modes design, approved by Trevor 2026-12-04). Worked out from the night's tally, so
 * nothing extra is stored. The score is the leaderboard's: song-fair unless the host picked plain.
 * Our own rules: only a strictly higher score takes the crown, and placings count as song-fair,
 * since a crown is won on one song. Pure TypeScript.
 */
import { sameSinger } from '../room/queue.ts';
import type { PartySettings } from './settings.ts';
import type { SongTally } from './tally.ts';

export interface Crown {
	name: string;
	/** The score that won it. */
	value: number;
	song: { title: string; artist: string };
	/** Songs sung since the crown changed hands that did not beat it. */
	held: number;
	/** The tally entry that won the crown. */
	entryId: string;
}

/** Who holds the crown after the songs in the tally (newest first), or null before any scored song. */
export function crownOf(tally: readonly SongTally[], party: Pick<PartySettings, 'score'>): Crown | null {
	let crown: Crown | null = null;
	for (const song of [...tally].reverse()) {
		let beaten = false;
		for (const singer of song.singers) {
			const value = party.score === 'plain' ? singer.score : (singer.fair ?? singer.score);
			if (value === null || (crown && value <= crown.value)) continue;
			crown = { name: singer.name, value, song: { title: song.title, artist: song.artist }, held: 0, entryId: song.entryId };
			beaten = true;
		}
		if (!beaten && crown) crown = { ...crown, held: crown.held + 1 };
	}
	return crown;
}

/**
 * What the last song did to the crown: someone took it from the holder, won the first crown of
 * the night, or the holder sang and kept it (with a better score or not). Null when the last song
 * had nothing to do with the crown.
 */
export type CrownNews = { kind: 'taken'; from: string } | { kind: 'first' } | { kind: 'kept' };

export function crownNews(tally: readonly SongTally[], party: Pick<PartySettings, 'score'>): CrownNews | null {
	const now = crownOf(tally, party);
	const last = tally[0];
	if (!now || !last) return null;
	const before = crownOf(tally.slice(1), party);
	if (!before) return { kind: 'first' };
	if (!sameSinger(before.name, now.name)) return { kind: 'taken', from: before.name };
	return last.singers.some((s) => sameSinger(s.name, now.name)) ? { kind: 'kept' } : null;
}
