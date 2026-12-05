<script lang="ts">
	// The + that adds a song to the queue, shown as a check while the song is in the queue, on every
	// list and page that shows songs (Trevor, 2026-12-05: "change the + to a check and keep it a
	// check in other potential searches. load checkmarks if in queue"). It turns back into + when
	// the song leaves the queue. `wide` is the song page's labelled button.
	import type { Song } from '#lib/core/songs/songs.ts';
	import { Check, Plus } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { song, queued, onadd, wide = false }: { song: Song; queued: boolean; onadd: () => void; wide?: boolean } = $props();
</script>

{#if queued}
	<span class="btn added" class:icon={!wide} class:wide role="img" aria-label={m.song_in_queue_label({ title: song.title })}>
		<Check size={20} aria-hidden="true" />{#if wide}<span aria-hidden="true">{m.song_in_queue()}</span>{/if}
	</span>
{:else if wide}
	<button class="btn primary wide" onclick={onadd}><Plus size={20} aria-hidden="true" />{m.song_add_to_queue()}</button>
{:else}
	<button class="btn icon" aria-label={m.song_add_label({ title: song.title })} onclick={onadd}><Plus size={20} aria-hidden="true" /></button>
{/if}

<style>
	.added {
		color: var(--pink);
		cursor: default;
	}
	.wide {
		gap: 0.4rem;
	}
</style>
