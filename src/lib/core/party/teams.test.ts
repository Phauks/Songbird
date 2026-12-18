import { describe, expect, it } from 'vitest';
import { handleSocketText } from '../room/hub.ts';
import { emptyRoom, type QueueEntry, type RoomState } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import { DEFAULT_PARTY, standingsBetweenSongs } from './settings.ts';
import type { SongTally } from './tally.ts';
import { entryTeam, fitTeams, joinTeam, MAX_TEAM_MEMBERS, plainRelay, relayEntry, shuffleTeams, smallestTeam, teamStandings, teamTurns, type Team } from './teams.ts';

/** The extras that used to start on: leaderboard, crowd vote and awards. */
const ALL_ON = { ...DEFAULT_PARTY, leaderboard: true, vote: true, awards: true };

let n = 0;
const ctx = { now: 1000, newId: () => `id${++n}` };
const entry = (id: string, singer: string, round = 0): QueueEntry => ({ id, song: DEMO_SONGS[0], singer, round, addedAt: 0 });
const two = (blue: string[], gold: string[]): Team[] => [
	{ id: 'blue', name: '', members: blue },
	{ id: 'gold', name: '', members: gold }
];

function room(party: Partial<RoomState['party']> = {}, teams: Team[] = two(['Ana', 'Chris'], ['Ben', 'Eli'])): RoomState {
	return { ...emptyRoom('ABCD'), party: { ...ALL_ON, teams: true, ...party }, teams };
}

function song(team: Team['id'] | undefined, score: number | null, extra: Partial<SongTally> = {}): SongTally {
	return {
		entryId: `t${++n}`,
		songId: 's',
		title: 'T',
		artist: 'A',
		at: 0,
		round: 0,
		singers: [{ name: 'X', score, fair: score }],
		cheers: 0,
		votes: {},
		voteStyle: 'stars',
		voteUntil: 0,
		team,
		...extra
	};
}

describe('teams', () => {
	it('follow the team count, keeping teams by color', () => {
		const teams = fitTeams(two(['Ana'], ['Ben']), 3);
		expect(teams.map((t) => t.id)).toEqual(['blue', 'gold', 'pink']);
		expect(teams[0].members).toEqual(['Ana']);
		expect(fitTeams(teams, 2)).toHaveLength(2);
	});

	it('move people between teams, and newcomers go to the smallest', () => {
		const teams = joinTeam(two(['Ana', 'Chris'], ['Ben']), 'ana', 'gold') as Team[];
		expect(teams[0].members).toEqual(['Chris']);
		expect(teams[1].members).toEqual(['Ben', 'ana']);
		expect(joinTeam(teams, 'Ben', null)).toMatchObject([{ members: ['Chris'] }, { members: ['ana'] }]);
		expect(joinTeam(teams, 'Ben', 'violet')).toBe('no-such-team');
		expect(smallestTeam(two(['Ana', 'Chris'], ['Ben']))).toBe('gold');
		const full = two(Array.from({ length: MAX_TEAM_MEMBERS }, (_, i) => `Guest ${i}`), []);
		expect(joinTeam(full, 'Zed', 'blue')).toBe('not-allowed');
		expect(joinTeam(full, 'Guest 4', 'blue')).not.toBe('not-allowed');
	});

	it('shuffle evenly, so sizes differ by at most one', () => {
		const teams = shuffleTeams(fitTeams([], 3), ['Ana', 'Ben', 'Chris', 'Dee', 'Eli', 'ana'], () => 0.5);
		expect(teams.map((t) => t.members.length).sort()).toEqual([1, 2, 2]);
		expect(teams.flatMap((t) => t.members).sort()).toEqual(['Ana', 'Ben', 'Chris', 'Dee', 'Eli']);
	});

	it('take turns in the queue, starting after the team that sang last', () => {
		const teams = two(['Ana', 'Chris'], ['Ben']);
		const queue = [entry('a', 'Ana'), entry('c', 'Chris'), entry('b', 'Ben'), entry('z', 'Zed'), entry('a2', 'Ana', 1)];
		expect(teamTurns(queue, teams, null).map((e) => e.id)).toEqual(['a', 'b', 'z', 'c', 'a2']);
		expect(teamTurns(queue, teams, 'blue').map((e) => e.id)).toEqual(['b', 'a', 'z', 'c', 'a2']);
	});

	it('turn a song into a team relay and back', () => {
		const teams = two(['Ana', 'Chris', 'Dee'], ['Ben']);
		const relay = relayEntry({ ...entry('a', 'chris'), cast: [['p1']] }, teams[0]);
		expect(relay).toMatchObject({ singer: 'Chris', partners: ['Ana', 'Dee'], team: 'blue' });
		expect(relay.cast).toBeUndefined();
		expect(entryTeam(teams, relay)).toBe('blue');
		const plain = plainRelay(relay);
		expect(plain.partners).toBeUndefined();
		expect(plain.team).toBeUndefined();
	});

	it('score from the songs sung for each team: average, total or best 3, by score, votes or cheers', () => {
		const teams = two([], []);
		const tally = [song('blue', 80), song('blue', 90), song('blue', 70), song('blue', 60), song('gold', 85), song(undefined, 100)];
		const party = { ...DEFAULT_PARTY };
		const average = teamStandings(tally, teams, party);
		expect(average.map((r) => [r.team.id, r.value, r.songs, r.place])).toEqual([
			['gold', 85, 1, 1],
			['blue', 75, 4, 2]
		]);
		expect(teamStandings(tally, teams, { ...party, teamScore: 'total' })[0]).toMatchObject({ team: { id: 'blue' }, value: 300 });
		expect(teamStandings(tally, teams, { ...party, teamScore: 'best3' }).find((r) => r.team.id === 'blue')!.value).toBe(80);
		const cheered = [song('blue', null, { cheers: 4 }), song('gold', null, { cheers: 9 })];
		expect(teamStandings(cheered, teams, { ...party, teamPoints: 'cheers' })[0].team.id).toBe('gold');
		const voted = [song('blue', null, { votes: { a: 5, b: 3 } })];
		expect(teamStandings(voted, teams, { ...party, teamPoints: 'votes' })[0]).toMatchObject({ team: { id: 'blue' }, value: 4 });
	});

	it('show the team scoreboard between songs, even with the leaderboard off', () => {
		expect(standingsBetweenSongs({ ...ALL_ON, teams: true, leaderboard: false }, 1)).toBe(true);
		expect(standingsBetweenSongs({ ...ALL_ON, leaderboard: false }, 1)).toBe(false);
	});
});

describe('teams in the room', () => {
	it('start when the host picks Teams, and Shuffle evenly deals out everyone here', () => {
		const state = { ...room({ teams: false }, []), history: [entry('h', 'Dee')] };
		const picked = applyMessage(state, { type: 'party', party: { teams: true } }, 'admin', ctx);
		expect(picked.kind === 'state' && picked.state.teams.map((t) => t.members)).toEqual([[], []]);
		const shuffled = applyMessage(state, { type: 'party', party: { teams: true, teamJoin: 'shuffle' } }, 'admin', { ...ctx, present: () => ['Ana', 'Ben', 'Cy'], random: () => 0 });
		expect(shuffled.kind === 'state' && shuffled.state.teams.flatMap((t) => t.members).sort()).toEqual(['Ana', 'Ben', 'Cy', 'Dee']);
	});

	it('lets phones pick a team, unless the host assigns', () => {
		const state = room({}, two([], []));
		const joined = applyMessage(state, { type: 'joinTeam', team: 'gold' }, 'guest', { ...ctx, sender: 'Fay' });
		expect(joined.kind === 'state' && joined.state.teams[1].members).toEqual(['Fay']);
		expect(applyMessage(room({ teamJoin: 'host' }), { type: 'joinTeam', team: 'gold' }, 'guest', { ...ctx, sender: 'Fay' })).toEqual({ kind: 'error', reason: 'host-picks-teams' });
		expect(applyMessage(room({ teams: false }), { type: 'joinTeam' }, 'guest', { ...ctx, sender: 'Fay' })).toEqual({ kind: 'error', reason: 'teams-off' });
		// With Shuffle evenly, a phone with no team can only ask to be put somewhere.
		const shuffle = room({ teamJoin: 'shuffle' }, two(['Ana', 'Chris'], ['Ben']));
		const asked = applyMessage(shuffle, { type: 'joinTeam' }, 'guest', { ...ctx, sender: 'Fay' });
		expect(asked.kind === 'state' && asked.state.teams[1].members).toEqual(['Ben', 'Fay']);
	});

	it('queues songs so teams take turns, with newcomers on the smallest team when shuffled', () => {
		let state = room({ teamJoin: 'shuffle' }, two(['Ana', 'Chris'], ['Ben']));
		for (const singer of ['Ana', 'Chris', 'Ben', 'Gus']) {
			const out = applyMessage(state, { type: 'enqueue', song: DEMO_SONGS[1], singer }, 'admin', ctx);
			if (out.kind === 'state') state = out.state;
		}
		expect(state.queue.map((e) => e.singer)).toEqual(['Ana', 'Ben', 'Chris', 'Gus']);
		expect(state.teams[1].members).toEqual(['Ben', 'Gus']);
	});

	it('lets the host rename, move, shuffle and make relay songs', () => {
		let state = { ...room(), queue: [entry('q1', 'Ana')] };
		const named = applyMessage(state, { type: 'teamName', team: 'blue', name: '  The Larks ' }, 'admin', ctx);
		expect(named.kind === 'state' && named.state.teams[0].name).toBe('The Larks');
		const moved = applyMessage(state, { type: 'teamMove', name: 'Ana', team: 'gold' }, 'admin', ctx);
		expect(moved.kind === 'state' && moved.state.teams[1].members).toContain('Ana');
		const relay = applyMessage(state, { type: 'teamRelay', entryId: 'q1', on: true }, 'admin', ctx);
		expect(relay.kind === 'state' && relay.state.queue[0]).toMatchObject({ singer: 'Ana', partners: ['Chris'], team: 'blue' });
		state = { ...state, queue: [entry('q2', 'Nobody')] };
		expect(applyMessage(state, { type: 'teamRelay', entryId: 'q2', on: true }, 'admin', ctx)).toEqual({ kind: 'error', reason: 'no-team' });
		const shuffled = applyMessage(state, { type: 'teamShuffle' }, 'admin', { ...ctx, random: () => 0 });
		expect(shuffled.kind === 'state' && shuffled.state.teams.flatMap((t) => t.members)).toHaveLength(5);
		expect(applyMessage(state, { type: 'teamShuffle' }, 'guest', ctx).kind).toBe('error');
	});

	it('records the team a finished song was sung for', () => {
		const state = { ...room(), nowPlaying: entry('np', 'Ben'), playback: { startedAt: 0, pausedAt: null } };
		const result = handleSocketText(state, JSON.stringify({ type: 'next' }), { role: 'admin' }, { now: 5000, newId: () => `h${++n}`, listeners: 0 });
		expect(result.state!.tally[0].team).toBe('gold');
	});
});
