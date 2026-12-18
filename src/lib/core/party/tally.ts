/**
 * The night's party record: one SongTally per song sung while any game or extra is on, with each
 * singer's plain and song-fair score, the cheers it got and the phones' votes. The leaderboard
 * and awards are worked out from it (standings.ts). It lives in the room, so phones and the
 * stage see it, and it clears when the host resets standings. Pure TypeScript.
 */
import type { SongScore } from '../singing/live-score.ts';
import { sameSinger, singersOf, type QueueEntry } from '../room/queue.ts';
import type { Battle } from './battle.ts';
import type { TeamColor } from './teams.ts';
import { TWIST_BONUS } from './twist-mix.ts';
import { fairScore, type FairInput } from './fair-score.ts';
import { judgeNeedsVotes, partyOn, type PartySettings, type TwistKind, type VoteStyle } from './settings.ts';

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
	/** Shares 0 to 1 and seconds of vibrato, for the awards and battle ties. */
	pitch?: number;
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
	/**
	 * Votes by a short key for each phone (voterKey), 1 to 5; a thumbs up counts 5. On a battle
	 * song several people sing at once, so each singer gets their own votes, keyed `voter.slot`.
	 */
	votes: Record<string, number>;
	voteStyle: VoteStyle;
	/** Server ms voting closes; 0 when nobody votes on it. */
	voteUntil: number;
	/** The battle this song was part of (battle.ts). */
	battle?: Battle;
	/** The team it was sung for, when playing Teams (teams.ts). */
	team?: TeamColor;
	/** The twist it was sung with (twists.ts), for the Bravest award. */
	twist?: TwistKind;
}

export interface SongExtras {
	cheers: number;
	/** What the song-fair score needs for this song; without it the fair score is the plain one. */
	fair?: FairInput | null;
	/** The team the song was sung for, when playing Teams. */
	team?: TeamColor | null;
}

/**
 * Adds the song that just ended to the tally, newest first. `score` is its SongScore when it was
 * scored. Does nothing while every game and extra is off.
 */
export function recordSong(
	tally: readonly SongTally[],
	party: PartySettings,
	entry: QueueEntry,
	score: SongScore | null,
	extras: SongExtras,
	now: number
): SongTally[] {
	if (!partyOn(party) || tally.some((song) => song.entryId === entry.id)) return [...tally];
	const scored = score && score.entryId === entry.id ? score : null;
	// A twisted song earns a bonus on the song-fair score when the host turns it on; the plain score stays as sung.
	const bonus = entry.twist && party.twistBonus ? TWIST_BONUS : 0;
	const singers = singersOf(entry).map((name): TallySinger => {
		const result = scored?.singers.find((s) => sameSinger(s.singer, name));
		if (!result) return { name, score: null, fair: null };
		return {
			name,
			score: result.total,
			fair: (extras.fair ? fairScore(result.total, extras.fair) : result.total) + bonus,
			pitch: result.pitch,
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
		voteUntil: party.vote || judgeNeedsVotes(entry.battle) ? now + VOTE_SECONDS * 1000 : 0
	};
	if (entry.battle) song.battle = entry.battle;
	if (extras.team) song.team = extras.team;
	if (entry.twist) song.twist = entry.twist.kind;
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

export type VoteRefusal = 'votes-off' | 'voting-closed' | 'no-device-id' | 'own-song' | 'pick-a-singer';

/**
 * Most votes kept for one song. Votes are keyed by device and each new device adds one, and the
 * room is one stored value of at most 2 MB (https://developers.cloudflare.com/durable-objects/platform/limits/),
 * so a script with made-up device ids cannot grow it for ever (second app review, finding 34). Our
 * own number: 200 people voting on each of 5 battle singers.
 */
export const MAX_VOTES_PER_SONG = 1000;

/** Whether a song's votes go to each singer apart: a battle song with everyone singing at once or trading lines. */
export function votesPerSinger(song: Pick<SongTally, 'battle' | 'singers'>): boolean {
	return !!song.battle && song.battle.format !== 'turns' && song.singers.length > 1;
}

/**
 * A phone's vote: 1 to 5 stars, or 5 for a thumbs up, for the song or (battles with everyone
 * singing) for one singer by position. A phone can change its vote until voting closes. A battle
 * judged by the crowd takes votes even when the Crowd vote extra is off.
 */
export function castVote(
	tally: readonly SongTally[],
	party: PartySettings,
	vote: { entryId: string; value: number; singer?: number },
	voter: { deviceId?: string; name?: string },
	now: number
): SongTally[] | VoteRefusal {
	const song = tally.find((s) => s.entryId === vote.entryId);
	if (!(party.vote || judgeNeedsVotes(song?.battle))) return 'votes-off';
	if (!song || now >= song.voteUntil) return 'voting-closed';
	if (!voter.deviceId) return 'no-device-id';
	if (voter.name && (song.battle?.singers ?? song.singers.map((s) => s.name)).some((name) => sameSinger(name, voter.name!)))
		return 'own-song';
	const apart = votesPerSinger(song);
	if (apart !== (vote.singer !== undefined) || (apart && vote.singer! >= song.singers.length)) return 'pick-a-singer';
	const value = song.voteStyle === 'thumbs' ? 5 : Math.round(vote.value);
	const key = apart ? `${voterKey(voter.deviceId)}.${vote.singer}` : voterKey(voter.deviceId);
	if (!(key in song.votes) && Object.keys(song.votes).length >= MAX_VOTES_PER_SONG) return 'voting-closed';
	const votes = { ...song.votes, [key]: value };
	return tally.map((s) => (s === song ? { ...s, votes } : s));
}

/** A phone's own vote on a song (or on one singer of a battle song), if it voted. */
export function myVote(song: Pick<SongTally, 'votes'>, deviceId: string, singer?: number): number | undefined {
	return song.votes[singer === undefined ? voterKey(deviceId) : `${voterKey(deviceId)}.${singer}`];
}

/**
 * A song's crowd result: stars on average (or thumbs counted) and how many phones voted. For a
 * battle song with votes per singer, pass the singer's position.
 */
export function crowdResult(
	song: Pick<SongTally, 'votes' | 'voteStyle'>,
	singer?: number
): { value: number; count: number } | null {
	const values = Object.entries(song.votes)
		.filter(([key]) => (singer === undefined ? !key.includes('.') : key.endsWith(`.${singer}`)))
		.map(([, value]) => value);
	if (!values.length) return null;
	if (song.voteStyle === 'thumbs') return { value: values.length, count: values.length };
	return { value: Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10, count: values.length };
}

/** Whether phones can still vote on a song. */
export function votingOpen(song: Pick<SongTally, 'voteUntil'>, now: number): boolean {
	return now < song.voteUntil;
}
