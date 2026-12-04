<script lang="ts">
	// The team scoreboard on the TV between songs (approved party modes mockup, board "Stage ·
	// Teams between songs", 2026-12-04): each team's score with its people, which team is up next,
	// and how the last song went for its team.
	import Crown from '@lucide/svelte/icons/crown';
	import { Users } from '#lib/ui/icons.ts';
	import type { PartySettings } from '#lib/core/party/settings.ts';
	import type { SongTally } from '#lib/core/party/tally.ts';
	import { entryTeam, teamStandings, type Team } from '#lib/core/party/teams.ts';
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { teamLine, teamName, teamValue } from '#lib/client/party-words.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { party, teams, tally, next, nextUp }: { party: PartySettings; teams: Team[]; tally: SongTally[]; next: QueueEntry | null; nextUp: string | null } = $props();

	const rows = $derived(teamStandings(tally, teams, party));
	const leader = $derived(rows[0] && rows[0].songs > 0 && rows[0].value > (rows[1]?.value ?? -Infinity) ? rows[0].team.id : null);
	const upId = $derived(next ? entryTeam(teams, next) : null);
	const up = $derived(teams.find((team) => team.id === upId) ?? null);
	const last = $derived(tally[0] ?? null);
	const lastTeam = $derived(last?.team ? (teams.find((team) => team.id === last.team) ?? null) : null);
	/** "Last song: Dee scored 88.0 for Blue team", for a scored song with one singer. */
	const lastLine = $derived.by(() => {
		if (!last || !lastTeam || party.teamPoints !== 'score' || last.singers.length !== 1) return null;
		const singer = last.singers[0];
		const score = party.score === 'plain' ? singer.score : (singer.fair ?? singer.score);
		return score === null ? null : m.teams_last_song({ name: singer.name, score: formatDecimal(score, 1), team: teamName(lastTeam) });
	});
</script>

<div class="board">
	<div class="teams" style:--columns={Math.min(teams.length, 4)}>
		{#each teams as team (team.id)}
			{@const row = rows.find((r) => r.team.id === team.id)}
			<div class="team" style:--team="var(--{team.id})">
				<div class="head">
					<b dir="auto">{teamName(team)}</b>
					{#if leader === team.id}<span class="leading"><Crown size={24} aria-hidden="true" />{m.teams_leading()}</span>{/if}
				</div>
				<p class="value">{teamValue(row?.value ?? 0)}</p>
				<p class="line" dir="auto">{teamLine(row?.songs ?? 0, team.members, party)}</p>
			</div>
		{/each}
	</div>
	{#if nextUp}
		<div class="card up" style:--team={up ? `var(--${up.id})` : 'var(--gold)'}>
			<Users size={44} aria-hidden="true" />
			<div>
				{#if up}<p class="eyebrow" dir="auto">{m.teams_up({ team: teamName(up) })}</p>{/if}
				<p class="next" dir="auto">{nextUp}</p>
			</div>
		</div>
	{/if}
	{#if lastLine}<p class="last" dir="auto">{lastLine}</p>{/if}
</div>

<style>
	.board {
		display: flex;
		flex-direction: column;
		gap: 28px;
		width: 100%;
		padding: 8px 16px;
	}
	.teams {
		display: grid;
		grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
		gap: 28px;
	}
	.team {
		padding: 22px 26px;
		border: 3px solid var(--team);
		border-radius: 22px;
		background: color-mix(in srgb, var(--team) 10%, transparent);
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.head b {
		font-size: 2rem;
		color: var(--team);
	}
	.leading {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--gold);
	}
	.value {
		margin: 0;
		font-size: 4rem;
		font-weight: 700;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}
	.line,
	.last {
		margin: 0;
		color: var(--muted);
		font-size: 1.05rem;
	}
	.up {
		display: flex;
		align-items: center;
		gap: 24px;
		padding: 26px 30px;
	}
	.up > :global(svg) {
		flex: none;
		color: var(--team);
	}
	.up .eyebrow {
		margin: 0;
		color: var(--team);
	}
	.next {
		margin: 0;
		font-size: 2.2rem;
		font-weight: 700;
	}
	.last {
		text-align: center;
		font-size: 1.1rem;
	}
</style>
