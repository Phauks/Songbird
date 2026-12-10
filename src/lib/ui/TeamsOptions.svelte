<script lang="ts">
	// Teams on the Game card (approved party modes mockup, board "Host: Teams sheet", 2026-12-04;
	// Games layout mockup, 2026-12-10): each team with its people (rename, move), Shuffle evenly
	// and End teams first, since they are used while singing, then how many teams, how people
	// join, the team score, where points come from and team relay songs.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { normalizeName, sameSinger, singersOf, type RoomState } from '#lib/core/room/queue.ts';
	import { TEAM_COUNTS, TEAM_JOINS, TEAM_POINTS, TEAM_SCORES, type PartySettings, type TeamJoin, type TeamPoints, type TeamScore } from '#lib/core/party/settings.ts';
	import { MAX_TEAM_NAME, smallestTeam, teamOf, teamStandings, type Team } from '#lib/core/party/teams.ts';
	import { teamName, teamValue, teamValueNote } from '#lib/client/party-words.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import { Check } from '#lib/ui/icons.ts';
	import Pencil from '@lucide/svelte/icons/pencil';
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import Shuffle from '@lucide/svelte/icons/shuffle';
	import CircleStop from '@lucide/svelte/icons/circle-stop';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);

	function set(change: Partial<PartySettings>) {
		room?.send({ type: 'party', party: change });
	}

	const SCORES: Record<TeamScore, () => string> = { average: m.teams_score_average, total: m.teams_score_total, best3: m.teams_score_best3 };
	const JOINS: Record<TeamJoin, () => string> = { pick: m.teams_join_pick, host: m.teams_join_host, shuffle: m.teams_join_shuffle };
	const POINTS: Record<TeamPoints, () => string> = { score: m.teams_points_score, votes: m.teams_points_votes, cheers: m.teams_points_cheers };

	const rows = $derived(teamStandings(live.tally, live.teams, party));
	/** People singing tonight who are on no team yet. */
	const unpicked = $derived.by(() => {
		const entries = [...(live.nowPlaying ? [live.nowPlaying] : []), ...live.queue, ...live.history];
		const out: string[] = [];
		for (const name of entries.flatMap(singersOf))
			if (!teamOf(live.teams, name) && !out.some((other) => sameSinger(other, name))) out.push(name);
		return out;
	});

	/** Move goes round the teams: Blue to Gold, Gold to Pink, the last back to the first. */
	function move(name: string, from: Team) {
		const index = live.teams.findIndex((team) => team.id === from.id);
		room?.send({ type: 'teamMove', name, team: live.teams[(index + 1) % live.teams.length].id });
	}

	let renaming = $state<Team['id'] | null>(null);
	let draft = $state('');
	function startRename(team: Team) {
		renaming = team.id;
		draft = team.name || teamName(team);
	}
	function saveName() {
		if (renaming) room?.send({ type: 'teamName', team: renaming, name: normalizeName(draft) });
		renaming = null;
	}
</script>

<div class="teams">
	<div class="grid">
		{#each live.teams as team (team.id)}
			{@const row = rows.find((r) => r.team.id === team.id)}
			<div class="team" style:--team="var(--{team.id})">
				<div class="head">
					{#if renaming === team.id}
						<input
							bind:value={draft}
							{@attach typing({ maxGraphemes: MAX_TEAM_NAME })}
							aria-label={m.teams_name_label({ team: teamName(team) })}
							enterkeyhint="done"
							onkeydown={(event) => event.key === 'Enter' && saveName()}
						/>
						<button class="btn ghost icon" aria-label={m.common_save()} onclick={saveName}><Check size={18} aria-hidden="true" /></button>
					{:else}
						<b dir="auto">{teamName(team)}</b>
						<button class="btn ghost icon" aria-label={m.teams_rename({ team: teamName(team) })} onclick={() => startRename(team)}><Pencil size={16} aria-hidden="true" /></button>
					{/if}
				</div>
				{#if row && row.songs > 0}
					<p class="score"><b>{teamValue(row.value)}</b> <span class="small">{teamValueNote(row.songs, party)}</span></p>
				{/if}
				{#each team.members as name (name)}
					<div class="member">
						<span dir="auto">{name}</span>
						<button class="btn ghost icon" aria-label={m.teams_move({ name })} onclick={() => move(name, team)}><ArrowLeftRight size={16} aria-hidden="true" /></button>
					</div>
				{:else}
					<p class="small">{m.teams_nobody()}</p>
				{/each}
			</div>
		{/each}
	</div>
	{#if unpicked.length}
		<p class="small" dir="auto">{m.teams_not_picked({ names: unpicked.join(', ') })}</p>
		{#if party.teamJoin !== 'pick'}
			<div class="chips">
				{#each unpicked as name (name)}
					<button class="chip" onclick={() => room?.send({ type: 'teamMove', name, team: smallestTeam(live.teams) })}>{name}</button>
				{/each}
			</div>
		{/if}
	{/if}

	<div class="actions">
		<button class="btn" onclick={() => room?.send({ type: 'teamShuffle' })}><Shuffle size={18} aria-hidden="true" />{m.teams_shuffle()}</button>
		<button class="btn ghost" onclick={() => set({ game: 'none' })}><CircleStop size={18} aria-hidden="true" />{m.teams_end()}</button>
	</div>
	<SettingGroup>
		<SettingRow title={m.teams_count()}>
			<Choices look="chips" label={m.teams_count()} value={party.teamCount} items={TEAM_COUNTS.map((value) => ({ value, label: String(value) }))} onpick={(teamCount) => set({ teamCount })} />
		</SettingRow>
		<SettingRow title={m.teams_join()}>
			<Choices look="chips" label={m.teams_join()} value={party.teamJoin} items={TEAM_JOINS.map((value) => ({ value, label: JOINS[value]() }))} onpick={(teamJoin) => set({ teamJoin })} />
		</SettingRow>
		<SettingRow title={m.teams_score()}>
			<Choices look="chips" label={m.teams_score()} value={party.teamScore} items={TEAM_SCORES.map((value) => ({ value, label: SCORES[value]() }))} onpick={(teamScore) => set({ teamScore })} />
		</SettingRow>
		<SettingRow title={m.teams_points()}>
			<Choices look="chips" label={m.teams_points()} value={party.teamPoints} items={TEAM_POINTS.map((value) => ({ value, label: POINTS[value]() }))} onpick={(teamPoints) => set({ teamPoints })} />
		</SettingRow>
		<SwitchRow title={m.teams_relay()} note={m.teams_relay_note()} checked={party.teamRelay} onclick={() => set({ teamRelay: !party.teamRelay })} />
	</SettingGroup>
</div>

<style>
	.teams {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: 0.75rem;
	}
	.team {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 0.75rem;
		border: 2px solid var(--team);
		border-radius: var(--radius);
	}
	.head,
	.member {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.head b {
		color: var(--team);
		font-family: var(--font-display);
		font-size: 1.1rem;
	}
	.head input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap);
		padding: 0 0.6rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--bg);
		color: var(--text);
		font-size: 1rem;
	}
	.score {
		margin: 0;
		font-size: 1.4rem;
	}
	.small {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.chips,
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
</style>
