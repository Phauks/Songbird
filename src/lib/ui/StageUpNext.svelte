<script lang="ts">
	// Up next on the Soundstage (approved Stage mockup, 2026-12-03): the next three songs, who sings
	// them and about when, and how many more are waiting. Each song carries a mark for its
	// preparation (approved mockup, Trevor 2026-12-05: https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD#artboard-Stage):
	// a check when ready, a ring that fills as it is prepared, a clock while it waits. It is one turn
	// of the side panel (StageSidePanel.svelte), which draws the card around it.
	import Check from '@lucide/svelte/icons/check';
	import Clock from '@lucide/svelte/icons/clock';
	import CircleAlert from '@lucide/svelte/icons/circle-exclamation-point';
	import { prepTrack, trackShare, upNextMark } from '#lib/core/prep/prep-track.ts';
	import type { SongPrep } from '#lib/core/prep/prep.ts';
	import { secondsUntil, type RoomState } from '#lib/core/room/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { formatWait } from '#lib/client/room.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		live,
		now,
		onStage,
		prep = {}
	}: { live: RoomState | null; now: number | undefined; onStage: boolean; prep?: Readonly<Record<string, SongPrep>> } = $props();

	const MARK_LABELS = { ready: m.prep_badge_ready, preparing: m.prep_badge_working, waiting: m.prep_badge_waiting, failed: m.prep_badge_failed };

	const upNext = $derived(live?.queue.slice(0, 3) ?? []);
	const more = $derived(Math.max(0, (live?.queue.length ?? 0) - 3));
</script>

<section class="next">
	<h2>{m.stage_up_next()}</h2>
	{#each upNext as item, index (item.id)}
		{@const wait = live ? formatWait(secondsUntil(live, item.id, now) ?? 0) : ''}
		{@const mystery = hiddenTitle(item, false)}
		{@const songPrep = prep[item.song.id]}
		{@const mark = upNextMark(songPrep)}
		<div class="item" class:first={index === 0}>
			<SongArt song={mystery ? { ...item.song, art: undefined } : item.song} size={52} radius={12} />
			<div>
				<strong dir="auto">{mystery ? m.roulette_mystery_song() : item.song.title}</strong>
				<span dir="auto"
					>{index === 0 && onStage ? m.stage_wait_soon({ singers: singerNames(item), wait }) : m.stage_wait({ singers: singerNames(item), wait })}</span
				>
			</div>
			<span class="mark {mark}" role="img" aria-label={MARK_LABELS[mark]()}>
				{#if mark === 'ready'}<Check size={28} strokeWidth={2.6} aria-hidden="true" />
				{:else if mark === 'preparing'}<i class="ring" style:--share="{trackShare(prepTrack(songPrep)) * 100}%"></i>
				{:else if mark === 'waiting'}<Clock size={26} aria-hidden="true" />
				{:else}<CircleAlert size={26} aria-hidden="true" />{/if}
			</span>
		</div>
	{:else}
		<p class="empty">{m.stage_nobody_yet()}</p>
	{/each}
	{#if more}<span class="more">{m.stage_and_more({ count: more })}</span>{/if}
</section>

<style>
	.next {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	h2 {
		margin: 0 0 4px;
		font-family: var(--font-display);
		font-size: max(24px, var(--read, 0px) * 1.1);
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
		font-size: max(20px, var(--read, 0px) * 1.05);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.item span,
	.empty {
		font-size: max(17px, var(--read, 0px));
		color: var(--muted);
	}
	.item .mark {
		flex: none;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		color: var(--faint);
	}
	.item .mark.ready {
		color: var(--good);
	}
	.item .mark.failed {
		color: var(--danger);
	}
	/* A ring that fills as the song is prepared: a progress meter, drawn with the theme's colors. */
	.ring {
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: conic-gradient(var(--blue) var(--share), var(--border) 0);
		mask: radial-gradient(circle, transparent 9px, currentColor 10px);
	}
	.more {
		font-size: max(17px, var(--read, 0px));
		color: var(--faint);
		padding-left: 12px;
	}
</style>
