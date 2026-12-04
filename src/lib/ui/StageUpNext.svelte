<script lang="ts">
	// Up next on the TV (approved Stage mockup, 2026-12-03): the next three songs, who sings them and
	// about when, and how many more are waiting.
	import { secondsUntil, type RoomState } from '#lib/core/room/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { formatWait } from '#lib/client/room.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { live, now, onStage }: { live: RoomState | null; now: number | undefined; onStage: boolean } = $props();

	const upNext = $derived(live?.queue.slice(0, 3) ?? []);
	const more = $derived(Math.max(0, (live?.queue.length ?? 0) - 3));
</script>

<section class="next">
	<h2>{m.stage_up_next()}</h2>
	{#each upNext as item, index (item.id)}
		{@const wait = live ? formatWait(secondsUntil(live, item.id, now) ?? 0) : ''}
		{@const mystery = hiddenTitle(item, false)}
		<div class="item" class:first={index === 0}>
			<SongArt song={mystery ? { ...item.song, art: undefined } : item.song} size={52} radius={12} />
			<div>
				<strong dir="auto">{mystery ? m.roulette_mystery_song() : item.song.title}</strong>
				<span dir="auto"
					>{index === 0 && onStage ? m.stage_wait_soon({ singers: singerNames(item), wait }) : m.stage_wait({ singers: singerNames(item), wait })}</span
				>
			</div>
		</div>
	{:else}
		<p class="empty">{m.stage_nobody_yet()}</p>
	{/each}
	{#if more}<span class="more">{m.stage_and_more({ count: more })}</span>{/if}
</section>

<style>
	.next {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 22px;
		border-radius: 22px;
		background: rgba(29, 18, 48, 0.85);
		border: 1px solid var(--border);
	}
	h2 {
		margin: 0 0 4px;
		font-family: var(--font-display);
		font-size: 24px;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 12px;
		border-radius: 14px;
	}
	.item.first {
		background: var(--surface-3);
	}
	.item div {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.item strong {
		font-size: 20px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.item span,
	.empty {
		font-size: 17px;
		color: var(--muted);
	}
	.more {
		font-size: 17px;
		color: var(--faint);
		padding-left: 12px;
	}
</style>
