<script lang="ts">
	// The Games place on the host screen (Games layout mockup, 2026-12-10,
	// https://claude.ai/artifact/E4jJHbzkXxjQ451Di3NNm4). It works like Settings (Trevor: "it becomes
	// like a setting nav, with picking on the left, where you can move extras, and details on the
	// right"): every game and every extra is a row in the list with its own switch, and the picked
	// one's settings show beside it. There is no switch for the whole of Games, and games can run
	// together (Trevor: "why not just have the individual games toggled on or off? would rather you
	// could see everything"). Fairness and Standings close the list. Pitch and scoring is set once
	// and works without any game, so it is a section of Settings.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { PartySettings } from '#lib/core/party/settings.ts';
	import { VOTE_SECONDS } from '#lib/core/party/tally.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import BattleOptions from '#lib/ui/BattleOptions.svelte';
	import GameExtras from '#lib/ui/GameExtras.svelte';
	import HostStandings from '#lib/ui/HostStandings.svelte';
	import RouletteOptions from '#lib/ui/RouletteOptions.svelte';
	import SectionsPlace, { type PlaceSection } from '#lib/ui/kit/SectionsPlace.svelte';
	import type { CardId } from '#lib/core/host/places.ts';
	import TeamsOptions from '#lib/ui/TeamsOptions.svelte';
	import { Trophy } from '#lib/ui/icons.ts';
	import Award from '@lucide/svelte/icons/award';
	import Crown from '@lucide/svelte/icons/crown';
	import Dices from '@lucide/svelte/icons/dices';
	import Medal from '@lucide/svelte/icons/medal';
	import Scale from '@lucide/svelte/icons/scale';
	import Star from '@lucide/svelte/icons/star';
	import Swords from '@lucide/svelte/icons/swords';
	import Users from '@lucide/svelte/icons/users';
	import WandSparkles from '@lucide/svelte/icons/wand-sparkles';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);

	type Toggle = 'battle' | 'roulette' | 'teams' | 'king' | 'leaderboard' | 'vote' | 'twists' | 'awards';
	function toggle(key: Toggle) {
		return { checked: party[key], onclick: () => room?.send({ type: 'party', party: { [key]: !party[key] } as Partial<PartySettings> }) };
	}

	const sections = $derived<PlaceSection<CardId>[]>([
		{ card: 'battle', heading: m.host_place_games(), label: m.party_game_battle(), note: m.party_game_battle_note(), icon: Swords, tone: 'var(--pink)', toggle: toggle('battle'), body: battle },
		{ card: 'roulette', label: m.party_game_roulette(), note: m.party_game_roulette_note(), icon: Dices, tone: 'var(--violet)', toggle: toggle('roulette'), body: roulette },
		{ card: 'teams', label: m.party_game_teams(), note: m.party_game_teams_note(), icon: Users, tone: 'var(--blue)', toggle: toggle('teams'), body: teams },
		{ card: 'king', label: m.party_game_king(), note: m.party_game_king_note(), icon: Crown, tone: 'var(--gold)', toggle: toggle('king'), body: king },
		{ card: 'leaderboard', heading: m.party_extras(), label: m.party_leaderboard(), note: m.party_leaderboard_note(), icon: Medal, tone: 'var(--gold)', toggle: toggle('leaderboard'), body: leaderboard },
		{ card: 'crowdVote', label: m.party_vote(), note: m.party_vote_note({ seconds: VOTE_SECONDS }), icon: Star, tone: 'var(--pink)', toggle: toggle('vote'), body: vote },
		{ card: 'twists', label: m.party_twists(), note: m.party_twists_note(), icon: WandSparkles, tone: 'var(--violet)', toggle: toggle('twists'), body: twists },
		{ card: 'awards', label: m.party_awards(), note: m.party_awards_note(), icon: Award, tone: 'var(--blue)', toggle: toggle('awards'), body: awards },
		{ card: 'fairness', rule: true, label: m.party_fairness(), note: m.party_fairness_note(), icon: Scale, tone: 'var(--muted)', body: fairness },
		{ card: 'standings', label: m.phone_tab_standings(), note: m.party_standings_note(), icon: Trophy, tone: 'var(--gold)', body: standings }
	]);
</script>

<SectionsPlace {sections} current={hostPlace.gamesSection} onopen={(card) => (hostPlace.gamesSection = card)} label={m.games_sections()} back={m.games_back()} wide />

{#snippet battle()}
	<section class="card"><BattleOptions {room} {live} /></section>
{/snippet}
{#snippet roulette()}
	<section class="card options"><RouletteOptions {room} {live} /></section>
{/snippet}
{#snippet teams()}
	<section class="card options"><TeamsOptions {room} {live} /></section>
{/snippet}
{#snippet king()}
	<section class="card"><p class="none">{m.party_no_settings()}</p></section>
{/snippet}
{#snippet leaderboard()}
	<GameExtras {room} {live} part="leaderboard" />
{/snippet}
{#snippet vote()}
	<GameExtras {room} {live} part="vote" />
{/snippet}
{#snippet twists()}
	<GameExtras {room} {live} part="twists" />
{/snippet}
{#snippet awards()}
	<section class="card"><p class="none">{m.party_no_settings()}</p></section>
{/snippet}
{#snippet fairness()}
	<GameExtras {room} {live} part="fairness" />
{/snippet}
{#snippet standings()}
	<HostStandings {room} {live} />
{/snippet}

<style>
	.options {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.none {
		margin: 0;
		color: var(--muted);
	}
</style>
