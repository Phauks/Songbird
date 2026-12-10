<script lang="ts">
	// A singer's own battle on their phone while it is sung (approved party modes mockup, board
	// "Phone · Battle", 2026-12-04): their live score against their rivals'.
	import type { QueueEntry, RoomState } from '#lib/core/room/queue.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDecimal, formatPercent } from '#lib/client/language.svelte.ts';
	import { battleStep } from '#lib/client/party-words.ts';
	import Swords from '@lucide/svelte/icons/swords';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, entry, name }: { room: RoomConnection; live: RoomState; entry: QueueEntry; name: string } = $props();

	const battle = $derived(entry.battle!);
	const step = $derived(battleStep(battle));
	/** Each singer's live score from their mic this song, if heard yet; me first. */
	const rows = $derived.by(() => {
		const scores = room.live?.entryId === entry.id ? Object.values(room.live.mics).map((mic) => mic.score) : [];
		const sorted = [...battle.singers].sort((a, b) => Number(sameSinger(b, name)) - Number(sameSinger(a, name)));
		return sorted.map((singer) => ({
			singer,
			me: sameSinger(singer, name),
			score: scores.find((score) => sameSinger(score.singer, singer)) ?? null
		}));
	});
	const scored = $derived(live.scoring.tune);
</script>

<section class="battle card" aria-labelledby="battle-title">
	<h2 id="battle-title"><Swords size={22} aria-hidden="true" /><span dir="auto">{m.battle_phone_title({ title: entry.song.title })}</span></h2>
	{#if step}<p class="step">{step}</p>{/if}
	{#if scored}
		<ul>
			{#each rows as row (row.singer)}
				<li class:me={row.me}>
					<span class="who" dir="auto">{row.me ? m.battle_you() : row.singer}</span>
					<b>{row.score ? formatDecimal(row.score.total, 1) : '…'}</b>
					{#if row.score}<span class="tune">{m.battle_in_tune({ percent: formatPercent(row.score.pitch) })}</span>{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.battle {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		border-color: var(--accent);
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		font-size: 1.1rem;
	}
	h2 :global(svg) {
		color: var(--pink);
	}
	.step {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	li {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	li.me {
		background: var(--accent-soft);
	}
	.who {
		flex: 1;
		font-weight: 700;
	}
	b {
		font-size: 1.4rem;
		font-variant-numeric: tabular-nums;
	}
	.tune {
		color: var(--muted);
		font-size: var(--text-small);
	}
</style>
