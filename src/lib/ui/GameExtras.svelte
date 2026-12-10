<script lang="ts">
	// The Extras card in Games (Games layout mockup, 2026-12-10): Leaderboard, Crowd vote, Twists
	// and Awards, each on its own switch with its settings under it only while it is on, then the
	// fairness locks while songs are ranked. The extras work with any game, or with none.
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { scoringOn } from '#lib/core/singing/live-score.ts';
	import { STANDINGS_SECONDS, TWISTS, type PartySettings, type RankBy, type ScoreKind, type ShowCount, type TwistKind, type TwistOften, type VoteStyle } from '#lib/core/party/settings.ts';
	import { TWIST_BONUS } from '#lib/core/party/twist-mix.ts';
	import { VOTE_SECONDS } from '#lib/core/party/tally.ts';
	import { TWIST_WORDS } from '#lib/client/party-words.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);
	const scored = $derived(scoringOn(live.scoring));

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

	const byScore = $derived(party.rankBy !== 'cheers' && party.rankBy !== 'votes');
	const kindNote = $derived(KINDS.find(([kind]) => kind === party.score)?.[2]() ?? '');
	/** The fairness locks apply while songs are ranked: the leaderboard, Teams or King of the stage. */
	const contests = $derived(party.leaderboard || party.game === 'teams' || party.game === 'king');
</script>

<section class="card extras" aria-labelledby="extras-title">
	<CardTitle id="extras-title" icon={Sparkles}>{m.party_extras()}</CardTitle>
	<SettingGroup>
		<SwitchRow title={m.party_leaderboard()} note={m.party_leaderboard_note()} checked={party.leaderboard} onclick={() => set({ leaderboard: !party.leaderboard })} />
		{#if party.leaderboard}
			<SettingRow sub title={m.party_rank_by()}>
				{#snippet children(id)}
					<select aria-labelledby={id} value={party.rankBy} onchange={(event) => set({ rankBy: event.currentTarget.value as RankBy })}>
						{#each RANKS as [value, label] (value)}<option {value}>{label()}</option>{/each}
					</select>
				{/snippet}
			</SettingRow>
			{#if byScore}
				<SettingRow sub title={m.party_score_kind()} note={kindNote}>
					{#snippet children(id)}
						<select aria-labelledby={id} value={party.score} onchange={(event) => set({ score: event.currentTarget.value as ScoreKind })}>
							{#each KINDS as [value, label] (value)}<option {value}>{label()}</option>{/each}
						</select>
					{/snippet}
				</SettingRow>
				{#if !scored}
					<p class="needs sub">
						<span>{m.party_needs_scoring()}</span>
						<button class="btn" onclick={() => hostPlace.reveal('scoring')}>{m.party_open_scoring()}</button>
					</p>
				{/if}
			{/if}
			<SettingRow sub title={m.party_show()}>
				<Choices look="chips" label={m.party_show()} value={party.show} items={SHOWS.map(([value, label]) => ({ value, label: label() }))} onpick={(show) => set({ show })} />
			</SettingRow>
			<SwitchRow sub title={m.party_between()} note={m.party_between_note({ seconds: STANDINGS_SECONDS })} checked={party.between} onclick={() => set({ between: !party.between })} />
			<SwitchRow sub title={m.party_kind()} note={m.party_kind_note()} checked={party.kind} onclick={() => set({ kind: !party.kind })} />
		{/if}

		<SwitchRow title={m.party_vote()} note={m.party_vote_note({ seconds: VOTE_SECONDS })} checked={party.vote} onclick={() => set({ vote: !party.vote })} />
		{#if party.vote}
			<SettingRow sub title={m.party_vote_style()}>
				<Choices look="chips" label={m.party_vote_style()} value={party.voteStyle} items={STYLES.map(([value, label]) => ({ value, label: label() }))} onpick={(voteStyle) => set({ voteStyle })} />
			</SettingRow>
			<SwitchRow sub title={m.party_vote_live()} note={m.party_vote_live_note()} checked={party.voteLive} onclick={() => set({ voteLive: !party.voteLive })} />
		{/if}

		<SwitchRow title={m.party_twists()} note={m.party_twists_note()} checked={party.twists} onclick={() => set({ twists: !party.twists })} />
		{#if party.twists}
			<SettingRow sub wide title={m.twists_which()} note={m.twists_limits_note()}>
				<div class="kinds">
					{#each TWISTS as kind (kind)}
						<Checkbox checked={party.twistKinds.includes(kind)} onchange={(on) => toggleTwist(kind, on)}>{TWIST_WORDS[kind].name()}</Checkbox>
					{/each}
				</div>
			</SettingRow>
			<SettingRow sub title={m.twists_often()} note={m.twists_often_note()}>
				<Choices look="chips" label={m.twists_often()} value={party.twistOften} items={OFTEN.map(([value, label]) => ({ value, label: label() }))} onpick={(twistOften) => set({ twistOften })} />
			</SettingRow>
			<SwitchRow sub title={m.twists_bonus()} note={m.twists_bonus_note({ points: TWIST_BONUS })} checked={party.twistBonus} onclick={() => set({ twistBonus: !party.twistBonus })} />
		{/if}

		<SwitchRow title={m.party_awards()} note={m.party_awards_note()} checked={party.awards} onclick={() => set({ awards: !party.awards })} />
	</SettingGroup>

	{#if contests}
		<SettingGroup title={m.party_fairness()}>
			<SwitchRow title={m.party_same_speed()} note={m.party_same_speed_note()} checked={party.sameSpeed} onclick={() => set({ sameSpeed: !party.sameSpeed })} />
			<SwitchRow title={m.party_no_guide()} note={m.party_no_guide_note()} checked={party.noGuide} onclick={() => set({ noGuide: !party.noGuide })} />
		</SettingGroup>
	{/if}
</section>

<style>
	.extras {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.kinds {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
		gap: 0.25rem 0.75rem;
	}
	.needs {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		margin: 0;
		color: var(--gold);
		font-size: var(--text-note);
	}
	.needs.sub {
		padding-inline-start: 1rem;
		border-inline-start: 2px solid var(--border);
		margin-inline-start: 0.25rem;
	}
</style>
