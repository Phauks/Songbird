/**
 * The card the Soundstage shows between songs, before the next song's get-ready countdown: the
 * battle winner, the last score, then the party leaderboard (party modes and scoring mockups,
 * approved 2026-12-03). Each takes the first part of the countdown, or shows for a while after
 * the last song when nothing is queued.
 */
import { READY_SECONDS, type QueueEntry, type RoomState } from '../room/queue.ts';
import { scoringOn, type SongScore } from '../singing/live-score.ts';
import { battleOutcome, type BattleOutcome } from '../party/battle.ts';
import { STANDINGS_SECONDS, standingsBetweenSongs, teamsOn } from '../party/settings.ts';
import type { SongTally } from '../party/tally.ts';

export type BetweenSongs =
	| { card: 'battleWin'; outcome: BattleOutcome; tally: SongTally }
	| { card: 'score'; score: SongScore }
	| { card: 'teams' }
	| { card: 'standings' };

/** How long each card stays after the last song when nobody is queued, in ms. */
export const AFTER_LAST_SONG_MS = { battleWin: 30_000, score: 30_000, scoreBeforeStandings: 15_000, standings: 45_000 };

/**
 * The card for now, or null. `entry` is the song on stage (null when none), `countdown` the
 * seconds left before it starts and `now` the room's clock in ms.
 */
export function betweenSongs(live: RoomState, entry: QueueEntry | null, countdown: number, now: number): BetweenSongs | null {
	const lastSong = live.history[0]?.id;
	const lastTally = live.tally[0] ?? null;
	const lastScore = live.scores[0] ?? null;
	/** Seconds of the countdown the party leaderboard takes (0 without Party games). */
	const standingsSeconds = standingsBetweenSongs(live.party, live.tally.length) ? STANDINGS_SECONDS : 0;
	const readySeconds = live.queueSettings.wait ?? READY_SECONDS;

	// A battle's last song just ended: the winner card takes the score card's place.
	if (lastTally?.battle && lastTally.entryId === lastSong) {
		const outcome = battleOutcome(live.tally, lastTally.battle.id, now);
		const showing = entry ? countdown > readySeconds + standingsSeconds : now - lastTally.at < AFTER_LAST_SONG_MS.battleWin;
		if (outcome?.done && showing) return { card: 'battleWin', outcome, tally: lastTally };
	}
	if (lastScore && scoringOn(live.scoring) && lastScore.entryId === lastSong) {
		const after = standingsSeconds ? AFTER_LAST_SONG_MS.scoreBeforeStandings : AFTER_LAST_SONG_MS.score;
		if (entry ? countdown > readySeconds + standingsSeconds : now - lastScore.at < after) return { card: 'score', score: lastScore };
	}
	// The leaderboard follows the score card, or shows alone after an unscored song.
	if (standingsSeconds > 0 && lastTally && lastTally.entryId === lastSong) {
		if (entry ? countdown > readySeconds : now - lastTally.at < AFTER_LAST_SONG_MS.standings)
			return { card: teamsOn(live.party) ? 'teams' : 'standings' };
	}
	return null;
}
