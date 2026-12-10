<script lang="ts">
	// Standings on the host screen, a section of Games: the same list guests see on
	// their Standings tab, with no row marked as the host's own (Trevor, 2026-12-05: "any page the
	// guest has access to, the host should have access to"; guest page mockup,
	// https://claude.ai/artifact/KjP2LEM2YGUWZ7FzkzVCNK#artboard-HostStandings). Reset standings
	// sits here, beside what it clears (Games layout mockup, 2026-12-10).
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { standingsShown, teamsOn } from '#lib/core/party/settings.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import PhoneStandings from '#lib/ui/PhoneStandings.svelte';
	import { Trophy } from '#lib/ui/icons.ts';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	let confirmReset = $state(false);

	function reset() {
		confirmReset = false;
		room?.send({ type: 'partyReset' });
	}
</script>

<section class="card" aria-labelledby="standings-title">
	<header class="head">
		<CardTitle id="standings-title" icon={Trophy}>{m.phone_tab_standings()}</CardTitle>
		{#if live.tally.length > 0 && !confirmReset}
			<button class="btn ghost" onclick={() => (confirmReset = true)}><RotateCcw size={18} aria-hidden="true" />{m.party_reset()}</button>
		{/if}
	</header>
	{#if !standingsShown(live.party)}<p class="hint">{m.party_standings_off()}</p>{/if}
	{#if confirmReset}
		<div class="sure">
			<span>{m.party_reset_sure()}</span>
			<button class="btn primary" onclick={reset}>{m.party_reset_yes()}</button>
			<button class="btn ghost" onclick={() => (confirmReset = false)}>{m.common_cancel()}</button>
		</div>
	{/if}
	<PhoneStandings party={live.party} tally={live.tally} name="" teams={teamsOn(live.party) ? live.teams : []} />
</section>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 0.5rem 0.75rem;
	}
	.hint {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.sure {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
</style>
