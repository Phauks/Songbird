<script lang="ts">
	// Teams on a phone (approved party modes mockup, board "Phone · Pick your team", 2026-12-04):
	// with people picking, a guest on no team picks one; otherwise it says the host will, and
	// with Shuffle evenly the phone asks the room for a place on the smallest team. On a team, a
	// small line says which one. The room checks every pick (party/teams.ts).
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { teamOf, teamStandings, type Team } from '#lib/core/party/teams.ts';
	import { teamName, teamPickNote, teamValue, teamValueNote } from '#lib/client/party-words.ts';
	import { Users, CircleCheck } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, name }: { room: RoomConnection; live: RoomState; name: string } = $props();

	const mine = $derived(teamOf(live.teams, name));
	const rows = $derived(teamStandings(live.tally, live.teams, live.party));
	let picked = $state<Team['id'] | null>(null);
	const choice = $derived(live.teams.find((team) => team.id === picked) ?? null);

	// Shuffle evenly: a phone that arrives late asks once for a place on the smallest team.
	let asked = false;
	$effect(() => {
		if (live.party.teamJoin === 'shuffle' && !mine && live.teams.length && !asked) {
			asked = true;
			room.send({ type: 'joinTeam' });
		}
	});
</script>

{#if mine}
	<p class="on" style:--team="var(--{mine.id})"><Users size={18} aria-hidden="true" /><span dir="auto">{m.teams_you_are_on({ team: teamName(mine) })}</span></p>
{:else if live.party.teamJoin === 'pick'}
	<section class="card pick" aria-labelledby="team-pick-title">
		<p class="eyebrow"><Users size={20} aria-hidden="true" />{m.teams_eyebrow()}</p>
		<h2 id="team-pick-title">{m.teams_pick_title()}</h2>
		<p class="note">{teamPickNote(live.party)}</p>
		{#each live.teams as team (team.id)}
			{@const row = rows.find((r) => r.team.id === team.id)}
			<button class="tile" class:selected={picked === team.id} aria-pressed={picked === team.id} style:--team="var(--{team.id})" onclick={() => (picked = team.id)}>
				<span class="head"><b dir="auto">{teamName(team)}</b>{#if picked === team.id}<CircleCheck size={22} aria-hidden="true" />{/if}</span>
				<span class="note" dir="auto">{team.members.length ? team.members.join(', ') : m.teams_nobody()}</span>
				{#if row && row.songs > 0}<span class="small">{teamValue(row.value)} {teamValueNote(row.songs, live.party)}</span>{/if}
			</button>
		{/each}
		<button class="btn primary" disabled={!choice} onclick={() => choice && room.send({ type: 'joinTeam', team: choice.id })}>
			{choice ? m.teams_join_button({ team: teamName(choice) }) : m.teams_pick_title()}
		</button>
		<p class="small center">{m.teams_host_can_move()}</p>
	</section>
{:else if live.party.teamJoin === 'host'}
	<p class="on"><Users size={18} aria-hidden="true" />{m.teams_waiting_host()}</p>
{/if}

<style>
	.pick {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.eyebrow {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		margin: 0;
		color: var(--pink);
	}
	h2 {
		margin: 0;
		font-size: 1.6rem;
	}
	.tile {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.25rem;
		width: 100%;
		min-height: 6rem;
		padding: 0.75rem 1rem;
		border-radius: var(--radius);
		border: 2px solid var(--team);
		background: var(--surface-2);
		color: var(--text);
		text-align: start;
		font: inherit;
	}
	.tile.selected {
		background: color-mix(in srgb, var(--team) 14%, var(--surface-2));
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		color: var(--team);
		font-size: 1.3rem;
	}
	.note,
	.small {
		margin: 0;
		color: var(--muted);
	}
	.small {
		font-size: var(--text-small);
	}
	.center {
		text-align: center;
	}
	.on {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		color: var(--team, var(--muted));
		font-weight: 700;
	}
</style>
