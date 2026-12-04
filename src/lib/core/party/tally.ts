/**
 * The night's party record: one SongTally per song sung while Party games is on, with each
 * singer's plain and song-fair score, the cheers it got and the phones' votes. The leaderboard
 * and awards are worked out from it (standings.ts). It lives in the room, so phones and the
 * stage see it, and it clears when the host resets standings. Pure TypeScript.
 */
import type { SongScore } from '../singing/live-score.ts';
import { sameSinger, singersOf, type QueueEntry } from '../room/queue.ts';
import { fairScore, type FairInput } from './fair-score.ts';
import type { PartySettings, VoteStyle } from './settings.ts';

/** Songs kept: plenty for one night. */
export const MAX_TALLY = 100;
/** Seconds phones have to vote after a song ends (design: 15 seconds, while the score card shows). */
export const VOTE_SECONDS = 15;

export interface TallySinger {
	name: string;
	/** Plain score 0 to 100, or null when the song was not scored. */
	score: number | null;
	/** The song-fair score (fair-score.ts), or null when not scored. */
	fair: number | null;
	/** Shares 0 to 1 and seconds of vibrato, for the awards. */
	steadiness?: number;
	timing?: number;
	vibrato?: number;
}

export interface SongTally {
	entryId: string;
	songId: string;
	title: string;
	artist: string;
	/** Server ms the song ended. */
	at: number;
	/** The main singer's turn number (QueueEntry.round), so placings can compare a round of turns. */
	round: number;
	singers: TallySinger[];
	cheers: number;
	/** Votes by a short key for each phone (voterKey), 1 to 5; a thumbs up counts 5. */
	votes: Record<string, number>;
	voteStyle: VoteStyle;
	/** Server ms voting closes; 0 when crowd vote was off. */
	voteUntil: number;
}

export interface SongExtras {
	cheers: number;
	/** What the song-fair score needs for this song; without it the fair score is the plain one. */
	fair?: FairInput | null;
}

/**
 * Adds the song that just ended to the tally, newest first. `score` is its SongScore when it was
 * scored. Does nothing while Party games is off.
 */
export function recordSong(
	tally: readonly SongTally[],
	party: PartySettings,
	entry: QueueEntry,
	score: SongScore | null,
	extras: SongExtras,
	now: number
): SongTally[] {
	if (!party.on || tally.some((song) => song.entryId === entry.id)) return [...tally];
	const scored = score && score.entryId === entry.id ? score : null;
	const singers = singersOf(entry).map((name): TallySinger => {
		const result = scored?.singers.find((s) => sameSinger(s.singer, name));
		if (!result) return { name, score: null, fair: null };
		return {
			name,
			score: result.total,
			fair: extras.fair ? fairScore(result.total, extras.fair) : result.total,
			steadiness: result.steadiness,
			timing: result.timing,
			vibrato: result.vibratoSeconds
		};
	});
	const song: SongTally = {
		entryId: entry.id,
		songId: entry.song.id,
		title: entry.song.title,
		artist: entry.song.artist,
		at: now,
		round: entry.round,
		singers,
		cheers: extras.cheers,
		votes: {},
		voteStyle: party.voteStyle,
		voteUntil: party.vote ? now + VOTE_SECONDS * 1000 : 0
	};
	return [song, ...tally].slice(0, MAX_TALLY);
}

/**
 * A short key for a phone, so votes are one per phone without putting the phone's id in the
 * room every screen receives (FNV-1a, 32 bits; not a secret, only not the id itself).
 */
export function voterKey(deviceId: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < deviceId.length; i++) {
		hash ^= deviceId.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(36);
}

export type VoteRefusal = 'votes-off' | 'voting-closed' | 'no-device-id' | 'own-song' | 'wifi-only';

/** A phone's vote: 1 to 5 stars, or 5 for a thumbs up. A phone can change its vote until voting closes. */
export function castVote(
	tally: readonly SongTally[],
	party: PartySettings,
	vote: { entryId: string; value: number },
	voter: { deviceId?: string; name?: string; onWifi?: boolean },
	now: number
): SongTally[] | VoteRefusal {
	if (!party.on || !party.vote) return 'votes-off';
	const song = tally.find((s) => s.entryId === vote.entryId);
	if (!song || now >= song.voteUntil) return 'voting-closed';
	if (!voter.deviceId) return 'no-device-id';
	if (party.voters === 'wifi' && !voter.onWifi) return 'wifi-only';
	if (voter.name && song.singers.some((s) => sameSinger(s.name, voter.name!))) return 'own-song';
	const value = song.voteStyle === 'thumbs' ? 5 : Math.round(vote.value);
	const votes = { ...song.votes, [voterKey(voter.deviceId)]: value };
	return tally.map((s) => (s === song ? { ...s, votes } : s));
}

/** A song's crowd result: stars on average (or thumbs counted) and how many phones voted. */
export function crowdResult(song: Pick<SongTally, 'votes' | 'voteStyle'>): { value: number; count: number } | null {
	const values = Object.values(song.votes);
	if (!values.length) return null;
	if (song.voteStyle === 'thumbs') return { value: values.length, count: values.length };
	return { value: Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10, count: values.length };
}

/** Whether phones can still vote on a song. */
export function votingOpen(song: Pick<SongTally, 'voteUntil'>, now: number): boolean {
	return now < song.voteUntil;
}
