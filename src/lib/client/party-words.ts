/**
 * Words for party games (src/lib/core/party): award titles, the leaderboard's heading, values and
 * the crowd's result. Core sends codes and numbers; this turns them into the screen's language.
 */
import { m } from '#lib/paraglide/messages.js';
import { formatDecimal, language } from '#lib/client/language.svelte.ts';
import type { BattleFormat, BattleJudge, PartySettings, TwistKind } from '#lib/core/party/settings.ts';
import type { Battle } from '#lib/core/party/battle.ts';
import type { AwardKind } from '#lib/core/party/standings.ts';
import { crowdResult, type SongTally } from '#lib/core/party/tally.ts';
import type { Team, TeamColor } from '#lib/core/party/teams.ts';
import type { Crown, CrownNews } from '#lib/core/party/king.ts';

const AWARD_WORDS: Record<AwardKind, () => string> = {
	steadiest: m.award_steadiest,
	'on-beat': m.award_on_beat,
	vibrato: m.award_vibrato,
	crowd: m.award_crowd,
	bravest: m.award_bravest
};

export function awardWords(kind: AwardKind): string {
	return AWARD_WORDS[kind]();
}

/** The small line above the leaderboard: what it ranks by. */
export function standingsEyebrow(party: Pick<PartySettings, 'rankBy' | 'score'>): string {
	if (party.rankBy === 'cheers') return m.party_eyebrow_cheers();
	if (party.rankBy === 'votes') return m.party_eyebrow_votes();
	if (party.score === 'placings') return m.party_eyebrow_placings();
	return party.score === 'plain' ? m.party_eyebrow_plain() : m.party_eyebrow_fair();
}

/** A leaderboard number: scores and star averages with one decimal, counts and points whole. */
export function standingValue(value: number, party: Pick<PartySettings, 'rankBy' | 'score'>): string {
	const whole = party.rankBy === 'cheers' || (party.rankBy !== 'votes' && party.score === 'placings') || !Number.isFinite(value) || Number.isInteger(value);
	return whole ? formatDecimal(value, 0) : formatDecimal(value, 1);
}

/** The crowd's result for a song, or null with no votes. */
export function crowdWords(song: Pick<SongTally, 'votes' | 'voteStyle'>, singer?: number): string | null {
	const result = crowdResult(song, singer);
	if (!result) return null;
	return song.voteStyle === 'thumbs'
		? m.party_crowd_thumbs({ count: result.count })
		: m.party_crowd_stars({ value: formatDecimal(result.value, 1), count: result.count });
}

export const FORMAT_WORDS: Record<BattleFormat, { name: () => string; note: () => string }> = {
	side: { name: m.battle_format_side, note: m.battle_format_side_note },
	turns: { name: m.battle_format_turns, note: m.battle_format_turns_note },
	trade: { name: m.battle_format_trade, note: m.battle_format_trade_note }
};

export const JUDGE_WORDS: Record<BattleJudge, { name: () => string; judged: () => string }> = {
	score: { name: m.battle_judge_score, judged: m.battle_judged_score },
	vote: { name: m.battle_judge_vote, judged: m.battle_judged_vote },
	half: { name: m.battle_judge_half, judged: m.battle_judged_half },
	cheers: { name: m.battle_judge_cheers, judged: m.battle_judged_cheers }
};

/** "Ana vs Ben", or a list for three or four singers. */
export function battleNames(names: readonly string[]): string {
	if (names.length === 2) return m.battle_vs({ a: names[0], b: names[1] });
	return new Intl.ListFormat(language(), { style: 'long', type: 'conjunction' }).format(names);
}

/** Where a battle song stands: "Round 2 of 3", "Ben's turn", both, or nothing. */
export function battleStep(battle: Battle): string {
	const parts: string[] = [];
	if (battle.rounds === 3) parts.push(m.battle_round_of({ round: battle.round }));
	if (battle.format === 'turns') parts.push(m.battle_turn_of({ name: battle.singers[battle.turn] }));
	return parts.join(' · ');
}

const TEAM_DEFAULT_NAMES: Record<TeamColor, () => string> = {
	blue: m.team_blue,
	gold: m.team_gold,
	pink: m.team_pink,
	violet: m.team_violet
};

/** A team's name: what the host called it, else "Blue team" and so on. */
export function teamName(team: Pick<Team, 'id' | 'name'>): string {
	return team.name || TEAM_DEFAULT_NAMES[team.id]();
}

/** A team score: scores and star averages with one decimal, cheers and totals of whole numbers whole. */
export function teamValue(value: number): string {
	return Number.isInteger(value) ? formatDecimal(value, 0) : formatDecimal(value, 1);
}

/** The small words after a team's score on the host card: "avg · 5 songs". */
export function teamValueNote(songs: number, party: Pick<PartySettings, 'teamScore'>): string {
	if (party.teamScore === 'total') return m.teams_value_total({ count: songs });
	if (party.teamScore === 'best3') return m.teams_value_best3({ count: songs });
	return m.teams_value_average({ count: songs });
}

/** The line under a team's score on the TV: "Average of 5 songs · Ana, Chris, Dee". */
export function teamLine(songs: number, members: readonly string[], party: Pick<PartySettings, 'teamScore'>): string {
	const names = members.join(', ');
	if (party.teamScore === 'total') return m.teams_line_total({ count: songs, names });
	if (party.teamScore === 'best3') return m.teams_line_best3({ count: songs, names });
	return m.teams_line_average({ count: songs, names });
}

/** What the phone's team picker says a team's score is. */
export function teamPickNote(party: Pick<PartySettings, 'teamScore'>): string {
	if (party.teamScore === 'total') return m.teams_pick_note_total();
	if (party.teamScore === 'best3') return m.teams_pick_note_best3();
	return m.teams_pick_note_average();
}

export const TWIST_WORDS: Record<TwistKind, { name: () => string; head: () => string; note: () => string }> = {
	keyUp: { name: m.twist_keyUp, head: m.twist_keyUp_head, note: m.twist_keyUp_note },
	faster: { name: m.twist_faster, head: m.twist_faster_head, note: m.twist_faster_note },
	vanish: { name: m.twist_vanish, head: m.twist_vanish_head, note: m.twist_vanish_note },
	noGuide: { name: m.twist_noGuide, head: m.twist_noGuide_head, note: m.twist_noGuide_note },
	notesOnly: { name: m.twist_notesOnly, head: m.twist_notesOnly_head, note: m.twist_notesOnly_note },
	ballad: { name: m.twist_ballad, head: m.twist_ballad_head, note: m.twist_ballad_note }
};

/** What the last song did to the crown, in words, or who holds it (King of the stage). */
export function crownWords(crown: Crown | null, news: CrownNews | null): string {
	if (!crown) return m.king_none();
	if (news?.kind === 'taken') return m.king_taken({ name: crown.name, from: news.from });
	if (news?.kind === 'first') return m.king_first({ name: crown.name });
	if (news?.kind === 'kept') return m.king_kept({ name: crown.name });
	return m.king_holds({ name: crown.name });
}

/** The score and song that won the crown: "88.2 on Mamma Mia". */
export function crownSong(crown: Crown): string {
	return m.king_with({ value: formatDecimal(crown.value, 1), title: crown.song.title });
}
