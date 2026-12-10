/**
 * Battle (party game): two to four singers on the same song, the fairest contest because song,
 * key, speed and mix are the same for everyone (party modes design, approved by Trevor
 * 2026-12-04). A battle rides on a queue entry (QueueEntry.battle), so fair rotation still
 * decides when it comes up; Take turns and Best of 3 add their next song to the front of the
 * queue as each song ends. Who won is worked out from the night's tally (tally.ts). Pure
 * TypeScript; the numbers and rules are our own design.
 */
import { MAX_PARTNERS, micsFor, normalizeName, sameSinger, type Mic, type QueueEntry } from '../room/queue.ts';
import { judgeNeedsVotes, type BattleFormat, type BattleJudge, type BattleRounds, type PartySettings } from './settings.ts';
import { crowdResult, votingOpen, type SongTally } from './tally.ts';

export { judgeNeedsVotes };

/** The rules a battle is fought by. */
export interface BattleRules {
	format: BattleFormat;
	judge: BattleJudge;
	rounds: BattleRounds;
}

export interface Battle extends BattleRules {
	id: string;
	/** Everyone in the battle, in mic order (mic 1 to the first). */
	singers: string[];
	/** Round of a Best of 3, from 1. */
	round: number;
	/** Take turns: whose turn this song is, by position in `singers`; 0 for the other formats. */
	turn: number;
}

/** Singers in one battle: a singer plus the queue's partners. */
export const MAX_BATTLE_SINGERS = MAX_PARTNERS + 1;
/** Seconds the winner card shows after the last song (party modes mockup). */
export const BATTLE_CARD_SECONDS = 10;
/** Seconds a phone challenge stays open. */
export const CHALLENGE_SECONDS = 5 * 60;

/**
 * The rules tidied: cheers can only judge Take turns, since a cheer from a phone is for the song
 * and side by side singers share one song. Otherwise cheers fall back to the score.
 */
export function battleRules(rules: BattleRules): BattleRules {
	return { ...rules, judge: rules.judge === 'cheers' && rules.format !== 'turns' ? 'score' : rules.judge };
}

/** The rules a new battle starts with: the host's defaults on the Battle card in Games. */
export function defaultRules(party: PartySettings): BattleRules {
	return battleRules({ format: party.battleFormat, judge: party.battleJudge, rounds: party.battleRounds });
}

/** A new battle for these singers, or null when they are not 2 to 4 different people. */
export function makeBattle(id: string, names: readonly string[], rules: BattleRules): Battle | null {
	const singers = names
		.map(normalizeName)
		.filter((name, i, all) => name && all.findIndex((other) => sameSinger(other, name)) === i);
	if (singers.length < 2 || singers.length > MAX_BATTLE_SINGERS || singers.length !== names.length) return null;
	return { id, singers, ...battleRules(rules), round: 1, turn: 0 };
}

/**
 * A queue entry set up for its battle song: everyone on it side by side or trading lines (the
 * default parts split), or one singer for their turn. Take turns plays the shorter version unless
 * the host picked a length, so a round does not take two whole songs.
 */
export function battleEntry(entry: QueueEntry, battle: Battle): QueueEntry {
	const { partners: _partners, cast: _cast, battle: _battle, ...rest } = entry;
	if (battle.format === 'turns')
		return { ...rest, singer: battle.singers[battle.turn], length: entry.length ?? 'shorter', battle };
	return { ...rest, singer: battle.singers[0], partners: battle.singers.slice(1), battle };
}

/** The entry back to a plain song for its first singer, when the host ends a battle before it starts. */
export function plainEntry(entry: QueueEntry): QueueEntry {
	const { battle, cast: _cast, partners: _partners, ...rest } = entry;
	return battle ? { ...rest, singer: battle.singers[0] } : entry;
}

/** One singer in one round of a battle. */
export interface BattleMark {
	name: string;
	/** Plain score, or null when not scored. */
	score: number | null;
	/** Share sung in tune 0 to 1, for ties. */
	pitch: number | null;
	/** Stars (1 to 5 on average) or thumbs counted, and how many phones voted. */
	crowd: { value: number; count: number } | null;
	cheers: number;
	/** What the judge goes by, 0 to 100 (cheers: the count); null when there is nothing to go by. */
	value: number | null;
}

export interface BattleRound {
	round: number;
	marks: BattleMark[];
	/** The round's winner, or null for no winner (nothing to judge by, or still voting). */
	winner: string | null;
	/** Phones can still vote on it. */
	voting: boolean;
}

export interface BattleOutcome {
	battle: Battle;
	rounds: BattleRound[];
	/** Rounds won by each singer, in `battle.singers` order. */
	wins: number[];
	/** All songs sung: no more turns or rounds come. */
	done: boolean;
	/** Still voting on the last song. */
	voting: boolean;
	/** The winner once done and votes are in; null for no winner. */
	winner: string | null;
}

/** The battle's songs in the tally, oldest first. */
export function battleSongs(tally: readonly SongTally[], battleId: string): SongTally[] {
	return tally.filter((song) => song.battle?.id === battleId).reverse();
}

/** The battle's result so far, from its songs in the tally; null when none have been sung. */
export function battleOutcome(tally: readonly SongTally[], battleId: string, now: number): BattleOutcome | null {
	const songs = battleSongs(tally, battleId);
	const last = songs.at(-1)?.battle;
	if (!last) return null;
	const rounds: BattleRound[] = [];
	for (let round = 1; round <= last.round; round++) {
		const inRound = songs.filter((song) => song.battle!.round === round);
		const marks = marksFor(last, inRound);
		const voting = judgeNeedsVotes(last) && inRound.some((song) => votingOpen(song, now));
		const complete = last.format === 'turns' ? inRound.length >= last.singers.length : inRound.length > 0;
		if (!complete) continue;
		rounds.push({ round, marks, voting, winner: voting ? null : winnerOf(marks) });
	}
	const wins = last.singers.map((name) => rounds.filter((r) => r.winner !== null && sameSinger(r.winner, name)).length);
	const done = nextBattle(tally, last) === null;
	const voting = rounds.some((r) => r.voting);
	return { battle: last, rounds, wins, done, voting, winner: done && !voting ? overallWinner(last, rounds, wins) : null };
}

/** Each singer's mark in one round: from their own song (Take turns) or their part of the shared one. */
function marksFor(battle: Battle, songs: readonly SongTally[]): BattleMark[] {
	const marks = battle.singers.map((name, slot): Omit<BattleMark, 'value'> => {
		const song = battle.format === 'turns' ? songs.find((s) => s.battle!.turn === slot) : songs[0];
		const sung = song?.singers.find((s) => sameSinger(s.name, name));
		return {
			name,
			score: sung?.score ?? null,
			pitch: sung?.pitch ?? null,
			crowd: song ? crowdResult(song, battle.format === 'turns' ? undefined : slot) : null,
			cheers: song?.cheers ?? 0
		};
	});
	const thumbs = songs[0]?.voteStyle === 'thumbs';
	const mostThumbs = Math.max(0, ...marks.map((mark) => mark.crowd?.value ?? 0));
	/** The crowd on a 0 to 100 scale: stars times 20, or thumbs against the most any singer got. */
	const crowd100 = (mark: Omit<BattleMark, 'value'>): number | null => {
		if (!mark.crowd) return null;
		return thumbs ? (mostThumbs ? (mark.crowd.value / mostThumbs) * 100 : 0) : mark.crowd.value * 20;
	};
	return marks.map((mark) => {
		switch (battle.judge) {
			case 'score':
				return { ...mark, value: mark.score };
			case 'vote':
				return { ...mark, value: crowd100(mark) };
			case 'half': {
				const parts = [mark.score, crowd100(mark)].filter((x): x is number => x !== null);
				return { ...mark, value: parts.length ? parts.reduce((a, b) => a + b, 0) / 2 : null };
			}
			case 'cheers':
				return { ...mark, value: mark.cheers };
		}
	});
}

/**
 * The best mark wins; ties go to the higher share in tune, then more cheers, then whoever sang
 * first (design doc, Fairness: Ties). No winner when nobody has anything to judge by.
 */
function winnerOf(marks: readonly BattleMark[]): string | null {
	if (marks.every((mark) => mark.value === null || mark.value === 0)) return null;
	const best = [...marks].sort(
		(a, b) => (b.value ?? -1) - (a.value ?? -1) || (b.pitch ?? -1) - (a.pitch ?? -1) || b.cheers - a.cheers
	)[0];
	return best.name;
}

/** Most rounds won; a tie in rounds goes to the higher total of what the judge went by. */
function overallWinner(battle: Battle, rounds: readonly BattleRound[], wins: readonly number[]): string | null {
	if (!rounds.length) return null;
	const total = (name: string) =>
		rounds.reduce((sum, r) => sum + (r.marks.find((mark) => sameSinger(mark.name, name))?.value ?? 0), 0);
	const ranked = battle.singers
		.map((name, i) => ({ name, wins: wins[i], total: total(name) }))
		.sort((a, b) => b.wins - a.wins || b.total - a.total);
	if (ranked[0].wins === 0 && ranked[0].total === 0) return null;
	return ranked[0].name;
}

/**
 * The battle's next song after `battle`'s, or null when it was the last: the next singer's turn,
 * or the next round of a Best of 3. Score and cheers know a round's winner straight away, so a
 * Best of 3 stops once someone has won two rounds; votes come in after the song, so a judge with
 * votes sings all three rounds and most round wins takes it.
 */
export function nextBattle(tally: readonly SongTally[], battle: Battle): Battle | null {
	if (battle.format === 'turns' && battle.turn < battle.singers.length - 1) return { ...battle, turn: battle.turn + 1 };
	if (battle.rounds !== 3 || battle.round >= 3) return null;
	if (!judgeNeedsVotes(battle)) {
		const songs = battleSongs(tally, battle.id);
		const wins = new Map<string, number>();
		for (let round = 1; round <= battle.round; round++) {
			const winner = winnerOf(marksFor(battle, songs.filter((song) => song.battle!.round === round)));
			if (winner) wins.set(winner, (wins.get(winner) ?? 0) + 1);
		}
		if ([...wins.values()].some((count) => count >= 2)) return null;
	}
	return { ...battle, round: battle.round + 1, turn: 0 };
}

/**
 * When a battle song ends: the entry for the battle's next song, to go to the front of the queue,
 * or null. `tally` already holds the song that ended.
 */
export function followUp(tally: readonly SongTally[], ended: QueueEntry, newId: () => string): QueueEntry | null {
	if (!ended.battle) return null;
	const next = nextBattle(tally, ended.battle);
	if (!next) return null;
	return battleEntry({ ...ended, id: newId(), deviceId: ended.deviceId, cast: undefined }, next);
}

/**
 * Extra ms the stage waits before the next song after a battle's last song, so the winner card
 * shows; with votes to count, long enough for voting to close and the winner to show.
 */
export function battleLead(tally: readonly SongTally[], ended: QueueEntry | null, scored: boolean, voteSeconds: number, scoreSeconds: number): number {
	const battle = ended?.battle;
	if (!battle || nextBattle(tally, battle) !== null) return 0;
	const card = judgeNeedsVotes(battle) ? voteSeconds + 5 : BATTLE_CARD_SECONDS;
	return Math.max(0, card - (scored ? scoreSeconds : 0)) * 1000;
}

/** A phone's challenge: sing my next song with me as a battle. */
export interface Challenge {
	id: string;
	/** The challenger's queued song that becomes the battle. */
	entryId: string;
	from: string;
	to: string;
	/** Server ms it was sent; it lapses after CHALLENGE_SECONDS. */
	at: number;
}

/** Challenges still open. */
export function openChallenges(challenges: readonly Challenge[], now: number): Challenge[] {
	return challenges.filter((c) => now - c.at < CHALLENGE_SECONDS * 1000);
}

/** People a phone can challenge tonight: everyone who has a song queued, on stage or sung, but not themselves. */
export function challengeable(entries: readonly QueueEntry[], me: string): string[] {
	const names: string[] = [];
	for (const entry of entries)
		for (const name of entry.battle?.singers ?? [entry.singer, ...(entry.partners ?? [])])
			if (!sameSinger(name, me) && !names.some((other) => sameSinger(other, name))) names.push(name);
	return names;
}

/**
 * The mic each singer will have when the battle song starts (micsFor: a singer's own phone, else
 * the wired mics in order), and whether the kinds differ, which the host is warned about since
 * phones hear more of the room (KaraFun help, cited in the design doc). Take turns sings one at a
 * time, so each singer is planned as if alone.
 */
export function battleMics(mics: readonly Mic[], entry: QueueEntry, battle: Battle): { plan: { name: string; mic: Mic | null }[]; mixed: boolean } {
	const micOf = (name: string, planned: readonly Mic[]) => planned.find((mic) => mic.singer !== null && sameSinger(mic.singer, name)) ?? null;
	const plan = battle.singers.map((name, turn) => {
		const planned = micsFor(mics, battleEntry(entry, { ...battle, turn }));
		return { name, mic: micOf(name, planned) };
	});
	const kinds = new Set(plan.map((p) => p.mic?.kind).filter(Boolean));
	return { plan, mixed: kinds.size > 1 };
}
