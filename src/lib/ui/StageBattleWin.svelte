<script lang="ts">
	// Who won a battle, on the TV after its last song (approved party modes mockup, board "Stage ·
	// Battle winner", 2026-12-04): the winner, how it was judged, and each singer's numbers.
	import type { BattleOutcome } from '#lib/core/party/battle.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import { formatDecimal, formatPercent } from '#lib/client/language.svelte.ts';
	import { JUDGE_WORDS } from '#lib/client/party-words.ts';
	import Crown from '@lucide/svelte/icons/crown';
	import Swords from '@lucide/svelte/icons/swords';
	import Star from '@lucide/svelte/icons/star';
	import ThumbsUp from '@lucide/svelte/icons/thumbs-up';
	import { m } from '#lib/paraglide/messages.js';

	let { outcome, title, thumbs, nextUp }: { outcome: BattleOutcome; title: string; thumbs: boolean; nextUp: string | null } = $props();

	const battle = $derived(outcome.battle);
	/** Each singer's marks: the last round for Best of 1, all rounds added up for Best of 3. */
	const cards = $derived(
		battle.singers.map((name, i) => {
			const marks = outcome.rounds.map((round) => round.marks.find((mark) => sameSinger(mark.name, name))!).filter(Boolean);
			const last = marks.at(-1);
			return {
				name,
				winner: outcome.winner !== null && sameSinger(outcome.winner, name),
				score: last?.score ?? null,
				pitch: last?.pitch ?? null,
				crowd: last?.crowd ?? null,
				cheers: last?.cheers ?? 0,
				wins: outcome.wins[i]
			};
		})
	);
	const heading = $derived(outcome.voting ? m.battle_counting() : outcome.winner ? m.battle_wins({ name: outcome.winner }) : m.battle_no_winner());
</script>

<div class="win">
	<div class="head">
		{#if outcome.winner}<Crown size={44} aria-hidden="true" />{:else}<Swords size={40} aria-hidden="true" />{/if}
		<h1 dir="auto">{heading}</h1>
		<p dir="auto">{title} · {JUDGE_WORDS[battle.judge].judged()}</p>
	</div>
	<div class="cards">
		{#each cards as card (card.name)}
			<div class="card" class:winner={card.winner}>
				<span class="name" dir="auto">{card.name}</span>
				{#if card.score !== null}<span class="big">{formatDecimal(card.score, 1)}</span>{/if}
				{#if card.pitch !== null}<span class="line"><span>{m.score_pitch()}</span><b>{formatPercent(card.pitch)}</b></span>{/if}
				{#if battle.rounds === 3}<span class="line"><span>{m.battle_rounds_won({ count: card.wins })}</span></span>{/if}
				{#if battle.judge === 'cheers'}<span class="line"><span>{m.battle_judge_cheers()}</span><b>{card.cheers}</b></span>{/if}
				{#if card.crowd && !outcome.voting}
					<span class="crowd">
						{#if thumbs}<ThumbsUp size={20} aria-hidden="true" />{m.party_crowd_thumbs({ count: card.crowd.count })}{:else}<Star size={20} aria-hidden="true" />{m.party_crowd_stars({ value: formatDecimal(card.crowd.value, 1), count: card.crowd.count })}{/if}
					</span>
				{/if}
			</div>
		{/each}
	</div>
	{#if nextUp}<p class="next" dir="auto">{nextUp}</p>{/if}
</div>

<style>
	.win {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 28px;
		width: 100%;
	}
	.head {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		color: var(--gold);
	}
	h1 {
		margin: 0;
		font-size: 3.4rem;
		color: var(--text);
	}
	.head p {
		margin: 0;
		font-size: 1.4rem;
		color: var(--muted);
	}
	.cards {
		display: flex;
		justify-content: center;
		gap: 32px;
		width: 100%;
	}
	.card {
		flex: 0 1 360px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 24px 28px;
		border-radius: 22px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.card.winner {
		background: color-mix(in srgb, var(--gold) 12%, var(--surface));
		border-color: var(--gold);
	}
	.name {
		font-size: 1.8rem;
		font-weight: 700;
	}
	.big {
		font-family: var(--font-display);
		font-size: 3.4rem;
		font-weight: 700;
		line-height: 1;
	}
	.winner .big {
		color: var(--gold);
	}
	.line {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 1.2rem;
		color: var(--muted);
	}
	.line b {
		color: var(--text);
	}
	.crowd {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 1.2rem;
		color: var(--gold);
	}
	.next {
		margin: 0;
		font-size: 1.3rem;
		color: var(--muted);
	}
</style>
