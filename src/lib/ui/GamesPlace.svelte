<script lang="ts">
	// The Games place on the host screen (Games layout mockup, 2026-12-10, https://claude.ai/artifact/5pWdZKBJby2w1C5cccczZB; Trevor, 2026-12-09:
	// "things show when off, layout scattered"). With Party games off it is one card: the switch.
	// With it on, that card also picks the game, and each card under it holds one thing: the
	// game's settings and the standings on one side, the extras on the other. Pitch and scoring is
	// set once and works without any game, so it is a section of Settings.
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { standingsShown, type PartyGame } from '#lib/core/party/settings.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import GameCard from '#lib/ui/GameCard.svelte';
	import GameExtras from '#lib/ui/GameExtras.svelte';
	import HostStandings from '#lib/ui/HostStandings.svelte';
	import PartyPopper from '@lucide/svelte/icons/party-popper';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);

	const GAMES: [PartyGame, () => string, () => string][] = [
		['none', m.party_game_none, m.party_game_none_note],
		['battle', m.party_game_battle, m.party_game_battle_note],
		['roulette', m.party_game_roulette, m.party_game_roulette_note],
		['teams', m.party_game_teams, m.party_game_teams_note],
		['king', m.party_game_king, m.party_game_king_note]
	];
	/** Battle, Roulette and Teams have settings; None and King of the stage have none. */
	const hasSettings = $derived(party.game === 'battle' || party.game === 'roulette' || party.game === 'teams');
	const standings = $derived(standingsShown(party));
</script>

<div class="games" class:off={!party.on}>
	<section class="card slot top" data-card="partyGames" tabindex="-1" aria-labelledby="party-title">
		<div class="head">
			<CardTitle id="party-title" icon={PartyPopper}>{m.party_title()}</CardTitle>
			<Switch checked={party.on} labelledby="party-title" onclick={() => room?.send({ type: 'party', party: { on: !party.on } })} />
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
				onpick={(game) => room?.send({ type: 'party', party: { game } })}
			/>
		{/if}
	</section>
	{#if party.on}
		<div class="cols">
			{#if hasSettings || standings}
				<div class="col">
					{#if hasSettings}<div class="slot" data-card="game" tabindex="-1"><GameCard {room} {live} /></div>{/if}
					{#if standings}<div class="slot" data-card="standings" tabindex="-1"><HostStandings {room} {live} /></div>{/if}
				</div>
			{/if}
			<div class="col">
				<div class="slot" data-card="extras" tabindex="-1"><GameExtras {room} {live} /></div>
			</div>
		</div>
	{/if}
</div>

<style>
	.games,
	.col {
		display: flex;
		flex-direction: column;
		gap: var(--card-gap);
	}
	/* Off: the one card keeps a readable width instead of stretching across a wide screen. */
	.off {
		max-width: 40rem;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.top {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.cols {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
		gap: var(--card-gap);
		align-items: start;
	}
	.slot {
		outline: none;
		scroll-margin-top: 6rem;
	}
</style>
