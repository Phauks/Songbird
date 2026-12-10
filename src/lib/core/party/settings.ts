/**
 * Party games: the host's settings (Games on the host screen). Design and mockups approved by
 * Trevor, 2026-12-04 ("look cool. get it in"): https://claude.ai/artifact/QMFh8kiaw7pUCrcsHzzXNc
 * and https://claude.ai/artifact/EgPJ6xaAokKaoezH5esTYK.
 *
 * Every game and every extra has its own switch, and they can run together; there is no switch
 * for the whole of Games (Trevor, 2026-12-10: "why not just have the individual games toggled on
 * or off?"). All are off in a new room, and with all off every screen behaves as it does without
 * games. Every way of ranking is a setting rather than one locked-in choice. Pure TypeScript.
 */

/** The games, each on its own switch. More games join this list as they are built. */
export const PARTY_GAMES = ['battle', 'roulette', 'teams', 'king'] as const;
export type PartyGame = (typeof PARTY_GAMES)[number];

/**
 * Battle formats: everyone sings at once on their own mic, the same song back to back, or the
 * song's lines split between the singers with the parts rules (like SingStar's Pass the Mic).
 */
export const BATTLE_FORMATS = ['side', 'turns', 'trade'] as const;
export type BattleFormat = (typeof BATTLE_FORMATS)[number];

/** Who wins a battle: the score, the crowd's votes, half of each, or cheers (Take turns only). */
export const BATTLE_JUDGES = ['score', 'vote', 'half', 'cheers'] as const;
export type BattleJudge = (typeof BATTLE_JUDGES)[number];

/** Whether a battle's judge needs the crowd's votes, so voting opens after each of its songs. */
export function judgeNeedsVotes(battle: { judge: BattleJudge } | undefined): boolean {
	return battle?.judge === 'vote' || battle?.judge === 'half';
}

/**
 * Roulette: what a spin picks. Both: a singer and a song. Singer: whose queued song plays next.
 * Song: a song for whoever is up next. Partner: someone to join the next song. Twist: a twist
 * (twists.ts) for the next song.
 */
export const SPIN_WHAT = ['both', 'singer', 'song', 'partner', 'twist'] as const;
export type SpinWhat = (typeof SPIN_WHAT)[number];

/** Roulette: who can come up. Everyone here, people who tapped "I'm in", or those who waited longest. */
export const SPIN_SINGERS = ['everyone', 'volunteers', 'longest'] as const;
export type SpinSingers = (typeof SPIN_SINGERS)[number];

/** Roulette: when it spins. When the host taps Spin, before every song, or before every third song. */
export const SPIN_WHEN = ['tap', 'every', 'third'] as const;
export type SpinWhen = (typeof SPIN_WHEN)[number];

/** Roulette passes each person gets tonight. */
export const SPIN_PASSES = [0, 1, 2, 3] as const;
export type SpinPasses = (typeof SPIN_PASSES)[number];

/** Teams: how many, how people join, how a team's songs make its score, and what gives points. */
export const TEAM_COUNTS = [2, 3, 4] as const;
export type TeamCount = (typeof TEAM_COUNTS)[number];
/** People pick a team on their phone, the host puts them on one, or Songbird shuffles them evenly. */
export const TEAM_JOINS = ['pick', 'host', 'shuffle'] as const;
export type TeamJoin = (typeof TEAM_JOINS)[number];
/** A team's score: the average of its songs, their total, or the average of its best 3. */
export const TEAM_SCORES = ['average', 'total', 'best3'] as const;
export type TeamScore = (typeof TEAM_SCORES)[number];
/** What a team song is worth: its score, the crowd's votes, or cheers. */
export const TEAM_POINTS = ['score', 'votes', 'cheers'] as const;
export type TeamPoints = (typeof TEAM_POINTS)[number];

/**
 * Twists: dares drawn before a song, made only from switches Songbird already has (party modes
 * design): key up 2, a bit faster, lyrics vanish for one chorus, no guide vocals, notes lane only,
 * slow ballad.
 */
export const TWISTS = ['keyUp', 'faster', 'vanish', 'noGuide', 'notesOnly', 'ballad'] as const;
export type TwistKind = (typeof TWISTS)[number];
/** How often a twist comes up: sometimes (1 song in 3), every song, or when the singer asks for one. */
export const TWIST_OFTEN = ['sometimes', 'every', 'choice'] as const;
export type TwistOften = (typeof TWIST_OFTEN)[number];

/** Best of 1 or best of 3 rounds. */
export const BATTLE_ROUNDS = [1, 3] as const;
export type BattleRounds = (typeof BATTLE_ROUNDS)[number];

/** What the leaderboard ranks people by. */
export const RANK_BY = ['best', 'top3', 'total', 'cheers', 'votes'] as const;
export type RankBy = (typeof RANK_BY)[number];

/**
 * Which number stands for a song when ranking by score: song-fair (fair-score.ts), the plain
 * score, or placings (3, 2 and 1 points within each round of turns).
 */
export const SCORE_KINDS = ['fair', 'plain', 'placings'] as const;
export type ScoreKind = (typeof SCORE_KINDS)[number];

/** How many places the stage shows; 0 means everyone. */
export const SHOW_COUNTS = [3, 5, 0] as const;
export type ShowCount = (typeof SHOW_COUNTS)[number];

/** How phones vote after a song: 1 to 5 stars, or a thumbs up. */
export const VOTE_STYLES = ['stars', 'thumbs'] as const;
export type VoteStyle = (typeof VOTE_STYLES)[number];


export interface PartySettings {
	/** Games, each on its own switch. */
	battle: boolean;
	roulette: boolean;
	teams: boolean;
	king: boolean;
	/** Extras, each on its own switch. */
	leaderboard: boolean;
	vote: boolean;
	awards: boolean;
	/** Leaderboard: what it ranks by, which score, how many places, kind mode, and whether the stage shows it between songs. */
	rankBy: RankBy;
	score: ScoreKind;
	show: ShowCount;
	kind: boolean;
	between: boolean;
	/** Crowd vote: style, and whether the stage shows the result while voting is open. Every phone in the room may vote. */
	voteStyle: VoteStyle;
	voteLive: boolean;
	/** Fairness in ranked songs: the lead vocals play at 0, so mics only hear the singer. Tempo and key stay the host's (Trevor, 2026-12-10: "games should not lock tempo and key"). */
	noGuide: boolean;
	/** Battle: whether phones can challenge each other, and the rules a new battle starts with. */
	challenges: boolean;
	battleFormat: BattleFormat;
	battleJudge: BattleJudge;
	battleRounds: BattleRounds;
	/** Roulette: what spins, where songs and singers come from, passes, when, and mystery songs. */
	spinWhat: SpinWhat;
	spinFavorites: boolean;
	spinSung: boolean;
	spinNotReady: boolean;
	spinSingers: SpinSingers;
	passes: SpinPasses;
	spinWhen: SpinWhen;
	mystery: boolean;
	/** Teams: how many, how people join, the team score, team relay songs, and what gives points. */
	teamCount: TeamCount;
	teamJoin: TeamJoin;
	teamScore: TeamScore;
	teamRelay: boolean;
	teamPoints: TeamPoints;
	/** Twists (an extra): which can come up, how often, and a bonus on the song-fair score. */
	twists: boolean;
	twistKinds: TwistKind[];
	twistOften: TwistOften;
	twistBonus: boolean;
}

export const DEFAULT_PARTY: PartySettings = {
	battle: false,
	roulette: false,
	teams: false,
	king: false,
	leaderboard: false,
	vote: false,
	awards: false,
	rankBy: 'best',
	score: 'fair',
	show: 5,
	kind: false,
	between: true,
	voteStyle: 'stars',
	voteLive: false,
	noGuide: true,
	challenges: true,
	battleFormat: 'side',
	battleJudge: 'score',
	battleRounds: 1,
	spinWhat: 'both',
	spinFavorites: true,
	spinSung: true,
	spinNotReady: false,
	spinSingers: 'everyone',
	passes: 1,
	spinWhen: 'tap',
	mystery: false,
	teamCount: 2,
	teamJoin: 'pick',
	teamScore: 'average',
	teamRelay: false,
	teamPoints: 'score',
	twists: false,
	twistKinds: [...TWISTS],
	twistOften: 'sometimes',
	twistBonus: false
};

const SWITCHES = [...PARTY_GAMES, 'leaderboard', 'vote', 'awards', 'kind', 'between', 'voteLive', 'noGuide', 'challenges', 'spinFavorites', 'spinSung', 'spinNotReady', 'mystery', 'teamRelay', 'twists', 'twistBonus'] as const;
const PICKS: { [K in keyof PartySettings]?: readonly unknown[] } = {
	rankBy: RANK_BY,
	score: SCORE_KINDS,
	show: SHOW_COUNTS,
	voteStyle: VOTE_STYLES,
	battleFormat: BATTLE_FORMATS,
	battleJudge: BATTLE_JUDGES,
	battleRounds: BATTLE_ROUNDS,
	spinWhat: SPIN_WHAT,
	spinSingers: SPIN_SINGERS,
	passes: SPIN_PASSES,
	spinWhen: SPIN_WHEN,
	teamCount: TEAM_COUNTS,
	teamJoin: TEAM_JOINS,
	teamScore: TEAM_SCORES,
	teamPoints: TEAM_POINTS,
	twistOften: TWIST_OFTEN
};
/** Settings that are a list of picks, each from its allowed values, without repeats. */
const LISTS: { [K in keyof PartySettings]?: readonly unknown[] } = { twistKinds: TWISTS };

/** Checks a change from the host screen; anything unknown or out of range drops the whole message. */
export function parsePartySettings(value: unknown): Partial<PartySettings> | null {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
	const input = value as Record<string, unknown>;
	const out: Record<string, unknown> = {};
	for (const [key, given] of Object.entries(input)) {
		if ((SWITCHES as readonly string[]).includes(key)) {
			if (typeof given !== 'boolean') return null;
		} else if (LISTS[key as keyof PartySettings]) {
			const allowed = LISTS[key as keyof PartySettings]!;
			if (!Array.isArray(given) || given.length > allowed.length || !given.every((v) => allowed.includes(v)) || new Set(given).size !== given.length) return null;
		} else {
			const allowed = PICKS[key as keyof PartySettings];
			if (!allowed || !allowed.includes(given)) return null;
		}
		out[key] = given;
	}
	return Object.keys(out).length ? (out as Partial<PartySettings>) : null;
}

/** Reads saved settings, keeping only what is still valid and filling in the rest. */
export function upgradeParty(saved: unknown): PartySettings {
	const party: PartySettings = { ...DEFAULT_PARTY };
	if (typeof saved !== 'object' || saved === null) return party;
	for (const [key, value] of Object.entries(saved)) {
		const one = parsePartySettings({ [key]: value });
		if (one) Object.assign(party, one);
	}
	return party;
}

/**
 * Whether any game or extra is on. Songs join the room's tally only then, so a room with all of
 * them off keeps no standings, votes or awards.
 */
export function partyOn(party: PartySettings): boolean {
	return party.battle || party.roulette || party.teams || party.king || party.leaderboard || party.vote || party.awards || party.twists;
}

/**
 * Whether songs are ranked, so the fairness lock applies: the leaderboard is on. Crowd votes alone
 * judge the performance, not the pitch, so they lock nothing.
 */
export function ranked(party: PartySettings): boolean {
	return party.leaderboard;
}

/** Whether Roulette is on. */
export function rouletteOn(party: PartySettings): boolean {
	return party.roulette;
}

/** Whether Battle is on, so battles can be set up and challenged. */
export function battlesOn(party: PartySettings): boolean {
	return party.battle;
}

/** Whether Teams is on. */
export function teamsOn(party: PartySettings): boolean {
	return party.teams;
}

/**
 * Whether songs are in a contest, so the fairness settings apply: the leaderboard, Teams or King
 * of the stage is on.
 */
export function contests(party: PartySettings): boolean {
	return party.leaderboard || party.teams || party.king;
}

/**
 * Whether the game in play has standings to show: a leaderboard, team scores or the crown. Guests
 * see them as the Standings tab, the host as a card in Games (Trevor, 2026-12-05: "any page the
 * guest has access to, the host should have access to").
 */
export function standingsShown(party: PartySettings): boolean {
	return contests(party);
}

/** Whether King of the stage is on. */
export function kingOn(party: PartySettings): boolean {
	return party.king;
}

/** Seconds the stage shows the leaderboard between songs (party modes mockup). */
export const STANDINGS_SECONDS = 6;

/**
 * Whether the stage shows the leaderboard (or, playing Teams, the team scoreboard) between songs
 * (always for Teams and King of the stage, whose crown shows there),
 * given how many songs the night's tally has.
 */
export function standingsBetweenSongs(party: PartySettings, talliedSongs: number): boolean {
	return contests(party) && party.between && talliedSongs > 0;
}
