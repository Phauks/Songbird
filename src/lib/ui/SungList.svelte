<script lang="ts">
	// Songs already sung in this room, under Up next in the Queue card (approved "Sung songs and
	// History" mockup, Trevor 2026-12-05: https://claude.ai/artifact/7FGzwj6FpYSkRmaGGDy1pD; "put
	// the played songs beneath the up next ones"). Newest first; the latest few show and the rest
	// fold (core/room/sung.ts). Each is a song row: preview, song page, heart, + to sing it again
	// and the "..." menu.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { foldSung } from '#lib/core/room/sung.ts';
	import { finalScore } from '#lib/core/singing/live-score.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { singersOf } from '#lib/core/room/queue.ts';
	import { joinNames } from '#lib/ui/library-format.ts';
	import SongRow from '#lib/ui/SongRow.svelte';
	import ScoreBadge from '#lib/ui/ScoreBadge.svelte';
	import { ChevronDown, ChevronUp, CircleCheck } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { live, actions }: { live: RoomState; actions: SongActions } = $props();

	let open = $state(false);
	const folded = $derived(foldSung(live.history, open));
	const titleId = $props.id();
</script>

{#if live.history.length}
	<section class="sung" aria-labelledby={titleId}>
		<h3 id={titleId} class="eyebrow">{m.queue_sung_count({ count: live.history.length })}</h3>
		<div class="rows">
			{#each folded.rows as entry (entry.id)}
				{@const score = finalScore(live.scores, entry.id)}
				<SongRow song={entry.song} {actions} line={singersOf(entry).length ? m.admin_song_line({ artist: entry.song.artist, singers: joinNames(singersOf(entry)) }) : entry.song.artist}>
					{#snippet lead()}<span class="done"><CircleCheck size={20} aria-hidden="true" /><span class="visually-hidden">{m.queue_sung()}</span></span>{/snippet}
					{#snippet meta()}{#if score !== undefined}<ScoreBadge {score} />{/if}{/snippet}
				</SongRow>
			{/each}
		</div>
		{#if folded.earlier || open}
			<button class="btn ghost fold" aria-expanded={open} onclick={() => (open = !open)}>
				{#if open}<ChevronUp size={18} aria-hidden="true" />{m.common_show_less()}{:else}<ChevronDown size={18} aria-hidden="true" />{m.queue_sung_more({ count: folded.earlier })}{/if}
			</button>
		{/if}
	</section>
{/if}

<style>
	.sung {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	h3 {
		margin: 0;
		color: var(--muted);
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		container-type: inline-size;
	}
	/* Sung rows sit back from the songs still to come. */
	.rows > :global(.songrow) {
		background: var(--surface);
		border: 1px solid var(--surface-3);
	}
	.done {
		flex: none;
		display: grid;
		color: var(--good-text);
	}
	/* Narrow (a phone's queue card): the Sung heading says it, so the check makes room for the song's name. */
	@container (max-width: 26rem) {
		.done {
			display: none;
		}
	}
	.fold {
		align-self: flex-start;
		color: var(--pink);
	}
</style>
