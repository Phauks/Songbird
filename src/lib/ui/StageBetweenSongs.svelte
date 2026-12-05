<script lang="ts">
	// The Soundstage between songs: the battle winner, the last score or the party leaderboard
	// (src/lib/core/stage/between-songs.ts), then the next singer's get-ready countdown with its
	// wheel, twist and song facts. From the approved Stage, scoring, party modes and facts mockups
	// (2026-12-03 and 2026-12-04).
	import { m } from '#lib/paraglide/messages.js';
	import type { QueueEntry, RoomState } from '#lib/core/room/queue.ts';
	import type { BetweenSongs } from '#lib/core/stage/between-songs.ts';
	import type { Fact } from '#lib/core/ports.ts';
	import { hiddenTitle, passesLeft } from '#lib/core/party/roulette.ts';
	import { votingOpen } from '#lib/core/party/tally.ts';
	import { crowdWords } from '#lib/client/party-words.ts';
	import { singerNames } from '#lib/client/words.ts';
	import FactStrip from './FactStrip.svelte';
	import GetReady from './GetReady.svelte';
	import ScoreCard from './ScoreCard.svelte';
	import StageBattleWin from './StageBattleWin.svelte';
	import StageStandings from './StageStandings.svelte';
	import StageTeams from './StageTeams.svelte';
	import StageTwist from './StageTwist.svelte';
	import StageWheel from './StageWheel.svelte';

	let {
		live,
		entry,
		card,
		countdown,
		now,
		reduced,
		fact
	}: {
		live: RoomState;
		/** The song on stage, or null when none. */
		entry: QueueEntry | null;
		card: BetweenSongs | null;
		/** Seconds before the song on stage starts. */
		countdown: number;
		now: number;
		reduced: boolean;
		/** One song fact for the get-ready countdown, as a line at the bottom; null when facts are off. */
		fact: Fact | null;
	} = $props();

	const nextUp = $derived(entry ? m.stage_next_up_in({ singers: singerNames(entry), seconds: Math.ceil(countdown) }) : null);
	/** The crowd's verdict on the score card, while or after phones vote (Party games, Crowd vote). */
	const crowd = $derived.by(() => {
		const last = live.tally[0];
		if (card?.card !== 'score' || !last || last.entryId !== card.score.entryId || !live.party.on || !live.party.vote) return null;
		if (!live.party.voteLive && votingOpen(last, now)) return m.party_voting_now();
		return crowdWords(last);
	});
</script>

{#if card?.card === 'battleWin'}
	<StageBattleWin outcome={card.outcome} title={card.tally.title} thumbs={card.tally.voteStyle === 'thumbs'} {nextUp} />
{:else if card?.card === 'score'}
	<ScoreCard score={card.score} scores={live.scores} {crowd} {nextUp} />
{:else if card?.card === 'teams'}
	<StageTeams party={live.party} teams={live.teams} tally={live.tally} next={entry} {nextUp} />
{:else if card}
	<StageStandings party={live.party} tally={live.tally} {now} {nextUp} />
{:else if entry && countdown > 0}
	{#if entry.roulette && live.party.on}
		{#key `${entry.id}:${entry.roulette.at}`}
			<StageWheel {entry} seconds={countdown} passes={passesLeft(live, entry.singer)} {reduced} />
		{/key}
	{:else if entry.twist && live.party.on}
		<StageTwist {entry} kinds={live.party.twistKinds} seconds={countdown} passes={passesLeft(live, entry.singer)} />
	{:else}
		<GetReady {entry} mics={live.mics} seconds={countdown} />
	{/if}
	{#if fact && !hiddenTitle(entry, false)}
		<div class="fact-line"><FactStrip {fact} /></div>
	{/if}
{/if}

<style>
	.fact-line {
		margin-top: auto;
	}
</style>
