<script lang="ts">
	// The Soundstage's quiet corner note (approved mockup, Trevor 2026-12-05:
	// https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD#artboard-Stage): "Getting 2 songs ready",
	// only while a song up next is not ready, and nothing at all while every one is. No machine
	// details on the Soundstage; the host's GPU button has them. It never blinks.
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import { songsGettingReady } from '#lib/core/prep/prep-track.ts';
	import type { SongPrep } from '#lib/core/prep/prep.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { m } from '#lib/paraglide/messages.js';

	/** As many songs as the Up next list shows (StageUpNext.svelte). */
	const UP_NEXT = 3;

	let { live, prep = {} }: { live: RoomState | null; prep?: Readonly<Record<string, SongPrep>> } = $props();

	const count = $derived(songsGettingReady((live?.queue ?? []).slice(0, UP_NEXT).map((entry) => entry.song.id), prep));
</script>

{#if count > 0}
	<div class="getting-ready" role="status">
		<LoaderCircle size={22} aria-hidden="true" />
		{m.stage_getting_songs_ready({ count })}
	</div>
{/if}

<style>
	.getting-ready {
		position: absolute;
		left: 28px;
		bottom: 24px;
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 18px;
		border-radius: var(--radius-pill);
		background: color-mix(in srgb, var(--surface) 85%, transparent);
		border: 1px solid var(--border);
		font-size: 18px;
		color: var(--text-soft);
		pointer-events: none;
	}
	.getting-ready :global(svg) {
		color: var(--blue);
	}
</style>
