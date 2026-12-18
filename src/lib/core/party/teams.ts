/**
 * Teams (party game): 2 to 4 teams with a name and a color take turns singing, with the normal
 * fair rotation inside each team (party modes design and mockups, approved by Trevor
 * 2026-12-04). People pick a team on their phone, the host puts them on one, or Songbird shuffles
 * everyone evenly. A team's score comes from its songs: their average, total, or best 3, by
 * score, crowd votes or cheers. A team relay song has the whole team sing, its lines split like a
 * duet (lyrics/parts.ts). Pure TypeScript; randomness comes in from the caller.
 */
import { MAX_PARTNERS, fairInsert, normalizeName, sameSinger, sungTonight, type QueueEntry, type RoomState } from '../room/queue.ts';
import { crowdResult, type SongTally } from './tally.ts';
import type { PartySettings, TeamCount } from './settings.ts';

/** Team colors, in the order teams are made; each is a color token in the UI kit (tokens.css). */
export const TEAM_COLORS = ['blue', 'gold', 'pink', 'violet'] as const;
export type TeamColor = (typeof TEAM_COLORS)[number];

export interface Team {
	/** The team's color, which is also its id. */
	id: TeamColor;
	/** The name the host gave it; empty means the default ("Blue team"). */
	name: string;
	members: string[];
}

export const MAX_TEAM_NAME = 24;

export type TeamRefusal = 'teams-off' | 'no-such-team' | 'host-picks-teams' | 'no-team';

/** The night's teams for a team count: teams kept by color, new ones empty, extra ones dropped. */
export function fitTeams(teams: readonly Team[], count: TeamCount): Team[] {
	return TEAM_COLORS.slice(0, count).map((id) => teams.find((team) => team.id === id) ?? { id, name: '', members: [] });
}

/** The team a person is on, if any. */
export function teamOf(teams: readonly Team[], name: string): Team | null {
	return teams.find((team) => team.members.some((member) => sameSinger(member, name))) ?? null;
}

/** The team a queue entry sings for: a relay song's team, else the main singer's. */
export function entryTeam(teams: readonly Team[], entry: Pick<QueueEntry, 'singer' | 'team'>): TeamColor | null {
	if (entry.team && teams.some((team) => team.id === entry.team)) return entry.team;
	return teamOf(teams, entry.singer)?.id ?? null;
}

/**
 * Most people on one team: each name makes the room's one stored value larger (2 MB at most,
 * https://developers.cloudflare.com/durable-objects/platform/limits/), so a script cannot grow it
 * for ever (second app review, finding 34). Our own number, far above the people in any room.
 */
export const MAX_TEAM_MEMBERS = 200;

/** Puts a person on a team (or, with null, on none), taking them off any other. */
export function joinTeam(teams: readonly Team[], name: string, id: TeamColor | null): Team[] | 'no-such-team' | 'not-allowed' {
	const person = normalizeName(name);
	if (id !== null && !teams.some((team) => team.id === id)) return 'no-such-team';
	const into = teams.find((team) => team.id === id);
	if (into && into.members.length >= MAX_TEAM_MEMBERS && !into.members.some((member) => sameSinger(member, person))) return 'not-allowed';
	return teams.map((team) => {
		const members = team.members.filter((member) => !sameSinger(member, person));
		return team.id === id ? { ...team, members: [...members, person] } : { ...team, members };
	});
}

/** The team with the fewest people, the first such one on a tie: where a late arrival goes. */
export function smallestTeam(teams: readonly Team[]): TeamColor | null {
	let best: Team | null = null;
	for (const team of teams) if (!best || team.members.length < best.members.length) best = team;
	return best?.id ?? null;
}

/** Shuffle evenly: everyone named is dealt out at random, so team sizes differ by at most one. */
export function shuffleTeams(teams: readonly Team[], names: readonly string[], random: () => number): Team[] {
	const people: string[] = [];
	for (const raw of names) {
		const name = normalizeName(raw);
		if (name && !people.some((other) => sameSinger(other, name))) people.push(name);
	}
	// Fisher-Yates shuffle.
	for (let i = people.length - 1; i > 0; i--) {
		const j = Math.min(i, Math.floor(random() * (i + 1)));
		[people[i], people[j]] = [people[j], people[i]];
	}
	return teams.map((team, t) => ({ ...team, members: people.filter((_, i) => i % teams.length === t) }));
}

/** The team whose song played last (on stage now, else the last one sung), so the next team follows it. */
export function lastTeam(state: Pick<RoomState, 'teams' | 'nowPlaying' | 'history'>): TeamColor | null {
	const last = state.nowPlaying ?? state.history[0];
	return last ? entryTeam(state.teams, last) : null;
}

/**
 * Teams take turns: the queue split into one lane per team (each in its own order, which fair
 * rotation set), then dealt out one song from each team in turn, starting with the team after the
 * one that sang last. Songs from people on no team come after each round of teams.
 */
export function teamTurns(queue: readonly QueueEntry[], teams: readonly Team[], last: TeamColor | null): QueueEntry[] {
	if (!teams.length) return [...queue];
	const lanes = new Map<TeamColor | null, QueueEntry[]>();
	for (const entry of queue) {
		const id = entryTeam(teams, entry);
		lanes.set(id, [...(lanes.get(id) ?? []), entry]);
	}
	const start = last ? (teams.findIndex((team) => team.id === last) + 1) % teams.length : 0;
	const order: (TeamColor | null)[] = [...teams.slice(start), ...teams.slice(0, start)].map((team) => team.id);
	order.push(null);
	const out: QueueEntry[] = [];
	while (out.length < queue.length)
		for (const id of order) {
			const next = lanes.get(id)?.shift();
			if (next) out.push(next);
		}
	return out;
}

/** Adds a song with teams on: fair rotation within the singer's team, then the teams take turns. */
export function teamInsert(state: RoomState, entry: Omit<QueueEntry, 'round'>): QueueEntry[] {
	const id = entryTeam(state.teams, entry);
	const lane = state.queue.filter((item) => entryTeam(state.teams, item) === id);
	const others = state.queue.filter((item) => entryTeam(state.teams, item) !== id);
	const placed = fairInsert(lane, entry, sungTonight(state));
	return teamTurns([...placed, ...others], state.teams, lastTeam(state));
}

/**
 * A team relay song: the whole team sings it (up to the most singers a song takes), the queued
 * singer first, and the lines split between them by the default parts split.
 */
export function relayEntry(entry: QueueEntry, team: Team): QueueEntry {
	const lead = team.members.find((member) => sameSinger(member, entry.singer)) ?? team.members[0] ?? entry.singer;
	const partners = team.members.filter((member) => !sameSinger(member, lead)).slice(0, MAX_PARTNERS);
	const { cast: _cast, ...rest } = entry;
	return { ...rest, singer: lead, partners, team: team.id };
}

/** A relay song back to a normal one: the queued singer alone. */
export function plainRelay(entry: QueueEntry): QueueEntry {
	const { cast: _cast, team: _team, partners: _partners, ...rest } = entry;
	return rest;
}

export interface TeamStanding {
	place: number;
	team: Team;
	/** Score, votes or cheers, per the host's team points and team score settings. */
	value: number;
	songs: number;
}

/** What one song is worth to its team: the average of its singers' scores, its crowd result, or its cheers. */
function songPoints(song: SongTally, party: Pick<PartySettings, 'teamPoints' | 'score'>): number | null {
	if (party.teamPoints === 'cheers') return song.cheers;
	if (party.teamPoints === 'votes') return crowdResult(song)?.value ?? null;
	const scores = song.singers.map((s) => (party.score === 'plain' ? s.score : (s.fair ?? s.score))).filter((v): v is number => v !== null);
	return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * The team scoreboard, best first. Songs count for the team they were sung for (SongTally.team),
 * so moving someone later leaves their earlier songs where they were. Ties keep the team order.
 */
export function teamStandings(
	tally: readonly SongTally[],
	teams: readonly Team[],
	party: Pick<PartySettings, 'teamPoints' | 'teamScore' | 'score'>
): TeamStanding[] {
	const rows = teams.map((team) => {
		const values = tally.filter((song) => song.team === team.id).map((song) => songPoints(song, party)).filter((v): v is number => v !== null);
		const sorted = [...values].sort((a, b) => b - a);
		const counted = party.teamScore === 'best3' ? sorted.slice(0, 3) : sorted;
		const total = counted.reduce((a, b) => a + b, 0);
		const value = party.teamScore === 'total' ? round1(total) : counted.length ? round1(total / counted.length) : 0;
		return { team, value, songs: values.length };
	});
	const ranked = rows.map((row, index) => ({ row, index })).sort((a, b) => b.row.value - a.row.value || a.index - b.index);
	return ranked.map(({ row }, i) => ({ ...row, place: i + 1 }));
}
