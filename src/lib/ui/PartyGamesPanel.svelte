<script lang="ts">
	// Admin's Party games card (approved party modes mockup, board "Host · Party games card",
	// 2026-12-04): the master switch, the game (None, Battle, Roulette, Teams or King of the stage) with its settings, the extras
	// (Leaderboard, Crowd vote, Twists, Awards) with their settings, and the fairness locks. Off by
	// default; with it off nothing on any screen changes.
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { scoringOn } from '#lib/core/singing/live-score.ts';
	import {
		BATTLE_FORMATS,
		BATTLE_JUDGES,
		STANDINGS_SECONDS,
		type BattleFormat,
		type PartyGame,
		type PartySettings,
		type RankBy,
		type ScoreKind,
		type ShowCount,
		type Voters,
		type VoteStyle,
		TWISTS,
		type TwistKind,
		type TwistOften
	} from '#lib/core/party/settings.ts';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { TWIST_BONUS } from '#lib/core/party/twist-mix.ts';
	import { FORMAT_WORDS, JUDGE_WORDS, TWIST_WORDS } from '#lib/client/party-words.ts';
	import RouletteOptions from '#lib/ui/RouletteOptions.svelte';
	import TeamsOptions from '#lib/ui/TeamsOptions.svelte';
	import { VOTE_SECONDS } from '#lib/core/party/tally.ts';
	import PartyPopper from '@lucide/svelte/icons/party-popper';
	import Trophy from '@lucide/svelte/icons/trophy';
	import Star from '@lucide/svelte/icons/star';
	import Award from '@lucide/svelte/icons/award';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);
	const scored = $derived(scoringOn(live.scoring));
	let confirmReset = $state(false);

	function set(change: Partial<PartySettings>) {
		room?.send({ type: 'party', party: change });
	}

	const RANKS: [RankBy, () => string][] = [
		['best', m.party_rank_best],
		['top3', m.party_rank_top3],
		['total', m.party_rank_total],
		['cheers', m.party_rank_cheers],
		['votes', m.party_rank_votes]
	];
	const KINDS: [ScoreKind, () => string, () => string][] = [
		['fair', m.party_score_fair, m.party_score_fair_note],
		['plain', m.party_score_plain, m.party_score_plain_note],
		['placings', m.party_score_placings, m.party_score_placings_note]
	];
	const SHOWS: [ShowCount, () => string][] = [
		[3, m.party_show_3],
		[5, m.party_show_5],
		[0, m.party_show_all]
	];
	const STYLES: [VoteStyle, () => string][] = [
		['stars', m.party_vote_stars],
		['thumbs', m.party_vote_thumbs]
	];
	const VOTER_CHOICES: [Voters, () => string][] = [
		['everyone', m.party_voters_everyone],
		['wifi', m.party_voters_wifi]
	];
	const GAMES: [PartyGame, () => string, () => string][] = [
		['none', m.party_game_none, m.party_game_none_note],
		['battle', m.party_game_battle, m.party_game_battle_note],
		['roulette', m.party_game_roulette, m.party_game_roulette_note],
		['teams', m.party_game_teams, m.party_game_teams_note],
		['king', m.party_game_king, m.party_game_king_note]
	];
	const OFTEN: [TwistOften, () => string][] = [
		['sometimes', m.twists_often_sometimes],
		['every', m.twists_often_every],
		['choice', m.twists_often_choice]
	];
	/** Turns one twist on or off in the list that can come up, keeping the list's order. */
	function toggleTwist(kind: TwistKind, on: boolean) {
		const kinds = TWISTS.filter((k) => (k === kind ? on : party.twistKinds.includes(k)));
		set({ twistKinds: kinds });
	}
	const judges = $derived(BATTLE_JUDGES.filter((judge) => judge !== 'cheers' || party.battleFormat === 'turns'));
	const battleNeedsScore = $derived(party.battleJudge === 'score' || party.battleJudge === 'half');

	/** Cheers judge only Take turns, so another format moves the default judge back to the score. */
	function pickFormat(battleFormat: BattleFormat) {
		set(battleFormat !== 'turns' && party.battleJudge === 'cheers' ? { battleFormat, battleJudge: 'score' } : { battleFormat });
	}

	const byScore = $derived(party.rankBy !== 'cheers' && party.rankBy !== 'votes');
	const kindNote = $derived(KINDS.find(([kind]) => kind === party.score)?.[2]() ?? '');

	function reset() {
		confirmReset = false;
		room?.send({ type: 'partyReset' });
	}
</script>

<section class="card party" aria-labelledby="party-title">
	<div class="head">
		<CardTitle id="party-title" icon={PartyPopper}>{m.party_title()}</CardTitle>
		<Switch checked={party.on} labelledby="party-title" onclick={() => set({ on: !party.on })} />
	</div>
	<p class="note">{m.party_note()}</p>

	{#if party.on}
		<Choices
			look="tiles"
			min="9rem"
			align="start"
			title={m.party_game()}
			value={party.game}
			items={GAMES.map(([value, label, detail]) => ({ value, label: label(), detail: detail() }))}
			onpick={(game) => set({ game })}
		/>
		{#if party.game === 'battle'}
			<div class="options">
				<SwitchRow title={m.battle_challenges()} note={m.battle_challenges_note()} checked={party.challenges} onclick={() => set({ challenges: !party.challenges })} />
				<span class="label">{m.battle_defaults()}</span>
				<Choices look="chips" title={m.battle_format()} value={party.battleFormat} items={BATTLE_FORMATS.map((value) => ({ value, label: FORMAT_WORDS[value].name() }))} onpick={pickFormat} />
				<p class="small">{FORMAT_WORDS[party.battleFormat].note()}</p>
				<Choices look="chips" title={m.battle_judge()} value={party.battleJudge} items={judges.map((value) => ({ value, label: JUDGE_WORDS[value].name() }))} onpick={(battleJudge) => set({ battleJudge })} />
				{#if battleNeedsScore && !scored}<p class="small warn">{m.battle_needs_scoring()}</p>{/if}
				<Choices
					look="chips"
					title={m.battle_rounds()}
					value={party.battleRounds}
					items={[
						{ value: 1 as const, label: m.battle_rounds_1() },
						{ value: 3 as const, label: m.battle_rounds_3() }
					]}
					onpick={(battleRounds) => set({ battleRounds })}
				/>
			</div>
		{/if}
		{#if party.game === 'roulette'}
			<div class="options"><RouletteOptions {room} {live} /></div>
		{/if}
		{#if party.game === 'teams'}
			<div class="options"><TeamsOptions {room} {live} /></div>
		{/if}

		<span class="label divided">{m.party_extras()}</span>
		<div class="extra">
			<Trophy size={20} aria-hidden="true" />
			<SwitchRow title={m.party_leaderboard()} note={m.party_leaderboard_note()} checked={party.leaderboard} onclick={() => set({ leaderboard: !party.leaderboard })} />
		</div>
		{#if party.leaderboard}
			<div class="options">
				<div class="pair">
					<Field label={m.party_rank_by()} grow>
						<select value={party.rankBy} onchange={(event) => set({ rankBy: event.currentTarget.value as RankBy })}>
							{#each RANKS as [value, label] (value)}<option {value}>{label()}</option>{/each}
						</select>
					</Field>
					{#if byScore}
						<Field label={m.party_score_kind()} grow>
							<select value={party.score} onchange={(event) => set({ score: event.currentTarget.value as ScoreKind })}>
								{#each KINDS as [value, label] (value)}<option {value}>{label()}</option>{/each}
							</select>
						</Field>
					{/if}
				</div>
				{#if byScore}<p class="small">{kindNote}</p>{/if}
				{#if byScore && !scored}<p class="small warn">{m.party_needs_scoring()}</p>{/if}
				<Choices look="chips" title={m.party_show()} value={party.show} items={SHOWS.map(([value, label]) => ({ value, label: label() }))} onpick={(show) => set({ show })} />
				<SwitchRow divided title={m.party_between()} note={m.party_between_note({ seconds: STANDINGS_SECONDS })} checked={party.between} onclick={() => set({ between: !party.between })} />
				<SwitchRow divided title={m.party_kind()} note={m.party_kind_note()} checked={party.kind} onclick={() => set({ kind: !party.kind })} />
			</div>
		{/if}

		<div class="extra divided">
			<Star size={20} aria-hidden="true" />
			<SwitchRow title={m.party_vote()} note={m.party_vote_note({ seconds: VOTE_SECONDS })} checked={party.vote} onclick={() => set({ vote: !party.vote })} />
		</div>
		{#if party.vote}
			<div class="options">
				<div class="pair">
					<Choices look="chips" title={m.party_vote_style()} value={party.voteStyle} items={STYLES.map(([value, label]) => ({ value, label: label() }))} onpick={(voteStyle) => set({ voteStyle })} />
					<Field label={m.party_voters()} grow>
						<select value={party.voters} onchange={(event) => set({ voters: event.currentTarget.value as Voters })}>
							{#each VOTER_CHOICES as [value, label] (value)}<option {value}>{label()}</option>{/each}
						</select>
					</Field>
				</div>
				<SwitchRow divided title={m.party_vote_live()} note={m.party_vote_live_note()} checked={party.voteLive} onclick={() => set({ voteLive: !party.voteLive })} />
			</div>
		{/if}

		<div class="extra divided">
			<Sparkles size={20} aria-hidden="true" />
			<SwitchRow title={m.party_twists()} note={m.party_twists_note()} checked={party.twists} onclick={() => set({ twists: !party.twists })} />
		</div>
		{#if party.twists}
			<div class="options">
				<span class="label">{m.twists_which()}</span>
				<div class="kinds">
					{#each TWISTS as kind (kind)}
						<Checkbox checked={party.twistKinds.includes(kind)} onchange={(on) => toggleTwist(kind, on)}>{TWIST_WORDS[kind].name()}</Checkbox>
					{/each}
				</div>
				<Choices look="chips" title={m.twists_often()} value={party.twistOften} items={OFTEN.map(([value, label]) => ({ value, label: label() }))} onpick={(twistOften) => set({ twistOften })} />
				<p class="small">{m.twists_often_note()}</p>
				<SwitchRow divided title={m.twists_bonus()} note={m.twists_bonus_note({ points: TWIST_BONUS })} checked={party.twistBonus} onclick={() => set({ twistBonus: !party.twistBonus })} />
				<p class="small">{m.twists_limits_note()}</p>
			</div>
		{/if}

		<div class="extra divided">
			<Award size={20} aria-hidden="true" />
			<SwitchRow title={m.party_awards()} note={m.party_awards_note()} checked={party.awards} onclick={() => set({ awards: !party.awards })} />
		</div>

		{#if party.leaderboard || party.game === 'teams' || party.game === 'king'}
			<span class="label divided">{m.party_fairness()}</span>
			<SwitchRow title={m.party_same_speed()} note={m.party_same_speed_note()} checked={party.sameSpeed} onclick={() => set({ sameSpeed: !party.sameSpeed })} />
			<SwitchRow divided title={m.party_no_guide()} note={m.party_no_guide_note()} checked={party.noGuide} onclick={() => set({ noGuide: !party.noGuide })} />
		{/if}

		<div class="actions divided">
			{#if confirmReset}
				<span>{m.party_reset_sure()}</span>
				<button class="btn primary" onclick={reset}>{m.party_reset_yes()}</button>
				<button class="btn ghost" onclick={() => (confirmReset = false)}>{m.common_cancel()}</button>
			{:else}
				<button class="btn ghost" disabled={live.tally.length === 0} onclick={() => (confirmReset = true)}><RotateCcw size={18} aria-hidden="true" />{m.party_reset()}</button>
			{/if}
		</div>
	{/if}
</section>

<style>
	.party {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.note,
	.small {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.small {
		font-size: var(--text-small);
	}
	.warn {
		color: var(--gold);
	}
	.label {
		font-size: var(--text-small);
		font-weight: 700;
		color: var(--muted);
	}
	.extra {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.extra > :global(svg) {
		flex: none;
		color: var(--title-icon);
	}
	.extra > :global(.row) {
		flex: 1;
	}
	.options {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding-inline-start: 2rem;
	}
	.kinds {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
		gap: 0.25rem 0.75rem;
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.divided {
		padding-top: 0.85rem;
		border-top: 1px solid var(--border);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
</style>
