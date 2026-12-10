<script lang="ts">
	// The card for the game in play (Games layout mockup, 2026-12-10): Battle, Roulette or Teams,
	// named after the game, with only that game's settings. None and King of the stage have no
	// settings, so they have no card. The games' own rules are in docs/party.md.
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { scoringOn } from '#lib/core/singing/live-score.ts';
	import { BATTLE_FORMATS, BATTLE_JUDGES, type BattleFormat, type PartySettings } from '#lib/core/party/settings.ts';
	import { FORMAT_WORDS, JUDGE_WORDS } from '#lib/client/party-words.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import RouletteOptions from '#lib/ui/RouletteOptions.svelte';
	import TeamsOptions from '#lib/ui/TeamsOptions.svelte';
	import Swords from '@lucide/svelte/icons/swords';
	import Dices from '@lucide/svelte/icons/dices';
	import Users from '@lucide/svelte/icons/users';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);
	const scored = $derived(scoringOn(live.scoring));

	function set(change: Partial<PartySettings>) {
		room?.send({ type: 'party', party: change });
	}

	const judges = $derived(BATTLE_JUDGES.filter((judge) => judge !== 'cheers' || party.battleFormat === 'turns'));
	const battleNeedsScore = $derived(party.battleJudge === 'score' || party.battleJudge === 'half');

	/** Cheers judge only Take turns, so another format moves the default judge back to the score. */
	function pickFormat(battleFormat: BattleFormat) {
		set(battleFormat !== 'turns' && party.battleJudge === 'cheers' ? { battleFormat, battleJudge: 'score' } : { battleFormat });
	}
</script>

<section class="card game" aria-labelledby="game-title">
	{#if party.game === 'battle'}
		<CardTitle id="game-title" icon={Swords}>{m.party_game_battle()}</CardTitle>
	{:else if party.game === 'roulette'}
		<CardTitle id="game-title" icon={Dices}>{m.party_game_roulette()}</CardTitle>
	{:else}
		<CardTitle id="game-title" icon={Users}>{m.party_game_teams()}</CardTitle>
	{/if}
	{#if party.game === 'battle'}
		<SettingGroup>
			<SwitchRow title={m.battle_challenges()} note={m.battle_challenges_note()} checked={party.challenges} onclick={() => set({ challenges: !party.challenges })} />
		</SettingGroup>
		<SettingGroup title={m.battle_defaults()}>
			<SettingRow title={m.battle_format()} note={FORMAT_WORDS[party.battleFormat].note()}>
				<Choices look="chips" label={m.battle_format()} value={party.battleFormat} items={BATTLE_FORMATS.map((value) => ({ value, label: FORMAT_WORDS[value].name() }))} onpick={pickFormat} />
			</SettingRow>
			<SettingRow title={m.battle_judge()}>
				<Choices look="chips" label={m.battle_judge()} value={party.battleJudge} items={judges.map((value) => ({ value, label: JUDGE_WORDS[value].name() }))} onpick={(battleJudge) => set({ battleJudge })} />
			</SettingRow>
			{#if battleNeedsScore && !scored}
				<p class="needs">
					<span>{m.battle_needs_scoring()}</span>
					<button class="btn" onclick={() => hostPlace.reveal('scoring')}>{m.party_open_scoring()}</button>
				</p>
			{/if}
			<SettingRow title={m.battle_rounds()}>
				<Choices
					look="chips"
					label={m.battle_rounds()}
					value={party.battleRounds}
					items={[
						{ value: 1 as const, label: m.battle_rounds_1() },
						{ value: 3 as const, label: m.battle_rounds_3() }
					]}
					onpick={(battleRounds) => set({ battleRounds })}
				/>
			</SettingRow>
		</SettingGroup>
	{/if}
	{#if party.game === 'roulette'}<RouletteOptions {room} {live} />{/if}
	{#if party.game === 'teams'}<TeamsOptions {room} {live} />{/if}
</section>

<style>
	.game {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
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
</style>
