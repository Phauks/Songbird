/**
 * Words for party games (src/lib/core/party): award titles, the leaderboard's heading, values and
 * the crowd's result. Core sends codes and numbers; this turns them into the screen's language.
 */
import { m } from '#lib/paraglide/messages.js';
import { formatDecimal } from '#lib/client/language.svelte.ts';
import type { PartySettings } from '#lib/core/party/settings.ts';
import type { AwardKind } from '#lib/core/party/standings.ts';
import { crowdResult, type SongTally } from '#lib/core/party/tally.ts';

const AWARD_WORDS: Record<AwardKind, () => string> = {
	steadiest: m.award_steadiest,
	'on-beat': m.award_on_beat,
	vibrato: m.award_vibrato,
	crowd: m.award_crowd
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
export function crowdWords(song: Pick<SongTally, 'votes' | 'voteStyle'>): string | null {
	const result = crowdResult(song);
	if (!result) return null;
	return song.voteStyle === 'thumbs'
		? m.party_crowd_thumbs({ count: result.count })
		: m.party_crowd_stars({ value: formatDecimal(result.value, 1), count: result.count });
}
