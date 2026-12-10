<script lang="ts">
	// The Games place on the host screen (Games layout mockup, 2026-12-10; Trevor: "why not just
	// have the individual games toggled on or off? would rather you could see everything"). There
	// is no switch for the whole of Games. Every game has its own card and switch, and they can run
	// together; the standings follow them while a contest is on. The extras are one card beside
	// them. Pitch and scoring is set once and works without any game, so it is a section of Settings.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { standingsShown, type PartySettings } from '#lib/core/party/settings.ts';
	import BattleOptions from '#lib/ui/BattleOptions.svelte';
	import GameCard from '#lib/ui/GameCard.svelte';
	import GameExtras from '#lib/ui/GameExtras.svelte';
	import HostStandings from '#lib/ui/HostStandings.svelte';
	import RouletteOptions from '#lib/ui/RouletteOptions.svelte';
	import TeamsOptions from '#lib/ui/TeamsOptions.svelte';
	import Crown from '@lucide/svelte/icons/crown';
	import Dices from '@lucide/svelte/icons/dices';
	import Swords from '@lucide/svelte/icons/swords';
	import Users from '@lucide/svelte/icons/users';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);

	// TEMP-MOCKUP: variant B for the review page, every setting shown even while its game is off.
	const showAll = typeof location !== 'undefined' && location.hash === '#all';

	function set(change: Partial<PartySettings>) {
		room?.send({ type: 'party', party: change });
	}
</script>

<div class="games">
	<div class="col">
		<div class="slot" data-card="battle" tabindex="-1">
			<GameCard icon={Swords} title={m.party_game_battle()} note={m.party_game_battle_note()} checked={party.battle} open={party.battle || showAll} onclick={() => set({ battle: !party.battle })}>
				<BattleOptions {room} {live} />
			</GameCard>
		</div>
		<div class="slot" data-card="roulette" tabindex="-1">
			<GameCard icon={Dices} title={m.party_game_roulette()} note={m.party_game_roulette_note()} checked={party.roulette} open={party.roulette || showAll} onclick={() => set({ roulette: !party.roulette })}>
				<RouletteOptions {room} {live} />
			</GameCard>
		</div>
		<div class="slot" data-card="teams" tabindex="-1">
			<GameCard icon={Users} title={m.party_game_teams()} note={m.party_game_teams_note()} checked={party.teams} open={party.teams || showAll} onclick={() => set({ teams: !party.teams })}>
				<TeamsOptions {room} {live} />
			</GameCard>
		</div>
		<div class="slot" data-card="king" tabindex="-1">
			<GameCard icon={Crown} title={m.party_game_king()} note={m.party_game_king_note()} checked={party.king} onclick={() => set({ king: !party.king })} />
		</div>
		{#if standingsShown(party)}
			<div class="slot" data-card="standings" tabindex="-1"><HostStandings {room} {live} /></div>
		{/if}
	</div>
	<div class="col">
		<div class="slot" data-card="extras" tabindex="-1"><GameExtras {room} {live} {showAll} /></div>
	</div>
</div>

<style>
	.games {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
		gap: var(--card-gap);
		align-items: start;
	}
	.col {
		display: flex;
		flex-direction: column;
		gap: var(--card-gap);
	}
	.slot {
		outline: none;
		scroll-margin-top: 6rem;
	}
</style>
