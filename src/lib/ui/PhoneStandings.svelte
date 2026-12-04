<script lang="ts">
	// The Standings tab on phones (approved party modes mockup, board "Phone · Standings tab",
	// 2026-12-04): the night's places with this guest's own row marked, their best song, and awards.
	import Crown from '@lucide/svelte/icons/crown';
	import Trophy from '@lucide/svelte/icons/trophy';
	import Medal from '@lucide/svelte/icons/medal';
	import type { PartySettings } from '#lib/core/party/settings.ts';
	import { awards, standings } from '#lib/core/party/standings.ts';
	import type { SongTally } from '#lib/core/party/tally.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import { awardWords, crownSong, crownWords, standingsEyebrow, standingValue, teamName, teamValue, teamValueNote } from '#lib/client/party-words.ts';
	import { teamOf, teamStandings, type Team } from '#lib/core/party/teams.ts';
	import { crownOf } from '#lib/core/party/king.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { party, tally, name, teams = [] }: { party: PartySettings; tally: SongTally[]; name: string; teams?: Team[] } = $props();

	/** Playing Teams: the team scores come first, with this guest's team marked. */
	const teamRows = $derived(teams.length ? teamStandings(tally, teams, party) : []);
	const myTeam = $derived(name ? teamOf(teams, name) : null);
	/** King of the stage: who holds the crown. */
	const crown = $derived(party.on && party.game === 'king' ? crownOf(tally, party) : null);
	const mineCrown = $derived(!!crown && !!name && sameSinger(crown.name, name));

	let view = $state<'people' | 'awards'>('people');
	const rows = $derived(standings(tally, party));
	const titles = $derived(awards(tally));
	const me = $derived(rows.find((row) => name && sameSinger(row.name, name)) ?? null);
	/** This guest's best scored song, with its plain score when the song-fair one differs. */
	const best = $derived.by(() => {
		let top: { title: string; fair: number; plain: number } | null = null;
		for (const song of tally)
			for (const singer of song.singers)
				if (name && sameSinger(singer.name, name) && singer.score !== null) {
					const fair = singer.fair ?? singer.score;
					if (!top || fair > top.fair) top = { title: song.title, fair, plain: singer.score };
				}
		return top;
	});
</script>

<section class="standings" aria-label={m.phone_tab_standings()}>
	{#if party.on && party.game === 'king'}
		<div class="row crown" class:mine={mineCrown}>
			<span class="who"><Crown size={20} aria-hidden="true" /><b dir="auto">{mineCrown ? m.king_you() : crownWords(crown, null)}</b></span>
			{#if crown}<span class="small" dir="auto">{crownSong(crown)}</span>{/if}
		</div>
	{/if}
	{#if teamRows.length}
		<p class="eyebrow">{m.teams_standings()}</p>
		<ol>
			{#each teamRows as row (row.team.id)}
				<li class="row team" class:mine={myTeam?.id === row.team.id} style:--team="var(--{row.team.id})">
					<span class="who">
						{#if row.place === 1 && row.songs > 0}<Crown size={20} aria-hidden="true" />{:else}<b class="place">{row.place}</b>{/if}
						<b dir="auto">{myTeam?.id === row.team.id ? m.teams_your_team({ team: teamName(row.team) }) : teamName(row.team)}</b>
					</span>
					<span><b class="value">{teamValue(row.value)}</b> <span class="small">{teamValueNote(row.songs, party)}</span></span>
				</li>
			{/each}
		</ol>
	{/if}
	{#if party.leaderboard}
		<p class="eyebrow">{standingsEyebrow(party)}</p>
		{#if party.awards}
			<Choices
				look="chips"
				label={m.phone_tab_standings()}
				value={view}
				items={[
					{ value: 'people', label: m.party_standings_people() },
					{ value: 'awards', label: m.party_standings_awards() }
				]}
				onpick={(picked) => (view = picked as 'people' | 'awards')}
			/>
		{/if}
		{#if view === 'awards' && party.awards}
			{#each titles as title (title.kind + title.name)}
				<div class="row">
					<span class="who"><b dir="auto">{title.name}</b></span>
					<span class="small" dir="auto">{m.party_award_for({ award: awardWords(title.kind), title: title.song.title })}</span>
				</div>
			{:else}
				<p class="note">{m.party_no_awards()}</p>
			{/each}
		{:else}
			<ol>
				{#each rows as row (row.name)}
					<li class="row" class:first={row.place === 1} class:mine={me === row}>
						<span class="who">
							{#if row.place === 1}<Crown size={20} aria-hidden="true" />{:else if row.place === 2}<Trophy size={20} aria-hidden="true" />{:else if row.place === 3}<Medal size={20} aria-hidden="true" />{:else}<b class="place">{row.place}</b>{/if}
							<b dir="auto">{me === row ? m.party_standings_you({ name: row.name }) : row.name}</b>
						</span>
						{#if !party.kind || row.place <= 3 || me === row}<b class="value">{standingValue(row.value, party)}</b>{/if}
					</li>
				{:else}
					<p class="note">{m.party_standings_empty()}</p>
				{/each}
			</ol>
			{#if best}
				<div class="card best">
					<span class="small">{m.party_your_best()}</span>
					<b dir="auto">{m.party_your_best_song({ title: best.title, value: formatDecimal(best.fair, 1) })}</b>
					{#if best.fair !== best.plain}<span class="small">{m.party_plain_was({ score: formatDecimal(best.plain, 1) })}</span>{/if}
				</div>
			{/if}
		{/if}
	{/if}
</section>

<style>
	.standings {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.eyebrow {
		margin: 0;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-height: var(--tap);
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface);
	}
	.row.first {
		background: color-mix(in srgb, var(--gold) 12%, transparent);
		border: 1px solid var(--gold);
	}
	.row.first :global(svg) {
		color: var(--gold);
	}
	.row.crown {
		border: 1px solid var(--gold);
	}
	.row.crown :global(svg) {
		color: var(--gold);
	}
	.row.team {
		border: 2px solid var(--team);
	}
	.row.team .who b {
		color: var(--team);
	}
	.row.mine {
		background: var(--accent-soft);
		border: 1px solid var(--accent);
	}
	.who {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.place {
		width: 20px;
		color: var(--faint);
	}
	.value {
		font-variant-numeric: tabular-nums;
	}
	.note,
	.small {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.small {
		color: var(--faint);
		font-size: var(--text-small);
	}
	.best {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
</style>
