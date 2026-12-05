<script lang="ts">
	// The + that adds a song to the queue, shown as a check while the song is in the queue, on every
	// list and page that shows songs (Trevor, 2026-12-05: "change the + to a check and keep it a
	// check in other potential searches. load checkmarks if in queue"). It turns back into + when
	// the song leaves the queue. With `onremove`, a tap on the check takes the song back out (Trevor,
	// 2026-12-05: "allow clicking a checkmarked "added to queue" song to uncheckmark it"); without it
	// (a guest who only sings with someone else) the check is just a mark. `wide` is the song page's
	// labelled button.
	import type { Song } from '#lib/core/songs/songs.ts';
	import { Check, Plus } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		song,
		queued,
		onadd,
		onremove,
		wide = false
	}: { song: Song; queued: boolean; onadd: () => void; onremove?: () => void; wide?: boolean } = $props();
</script>

{#if queued && onremove && wide}
	<!-- The name stays the words shown; what a tap does is the description. -->
	<button class="btn added wide" title={m.song_remove_label({ title: song.title })} onclick={onremove}>
		<Check size={20} aria-hidden="true" />{m.song_in_queue()}
	</button>
{:else if queued && onremove}
	<button class="btn added icon" aria-label={m.song_remove_label({ title: song.title })} title={m.song_remove_label({ title: song.title })} onclick={onremove}>
		<Check size={20} aria-hidden="true" />
	</button>
{:else if queued}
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
	}
	span.added {
		cursor: default;
	}
	.wide {
		gap: 0.4rem;
	}
</style>
