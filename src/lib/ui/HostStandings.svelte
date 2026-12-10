<script lang="ts">
	// Standings on the host screen, the first card in Games while a game has them: the same list
	// guests see on their Standings tab, with no row marked as the host's own (Trevor, 2026-12-05:
	// "any page the guest has access to, the host should have access to"; guest page mockup,
	// https://claude.ai/artifact/KjP2LEM2YGUWZ7FzkzVCNK#artboard-HostStandings).
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { teamsOn } from '#lib/core/party/settings.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import PhoneStandings from '#lib/ui/PhoneStandings.svelte';
	import { Trophy } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { live }: { live: RoomState } = $props();
</script>

<section class="card" aria-labelledby="standings-title">
	<CardTitle id="standings-title" icon={Trophy}>{m.phone_tab_standings()}</CardTitle>
	<PhoneStandings party={live.party} tally={live.tally} name="" teams={teamsOn(live.party) ? live.teams : []} />
</section>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
</style>
