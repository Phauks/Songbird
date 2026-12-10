<script lang="ts">
	// A song's art that plays its 30-second preview when tapped (approved previews mockup,
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy). A ring around the art fills as it plays;
	// a song with no preview shows plain art. Only one preview plays at a time (preview.svelte.ts).
	import { preview } from '#lib/client/preview.svelte.ts';
	import { previewProgress } from '#lib/core/songs/preview.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { Play, Square } from '#lib/ui/icons.ts';
	import SongArt from './SongArt.svelte';

	/** `size` is the whole button, ring included; at least the 44px tap size. */
	let { song, size = 52 }: { song: Song; size?: number } = $props();

	const on = $derived(preview.playing === song.id);
	const progress = $derived(on ? previewProgress(preview.time, preview.length) : 0);

	// A row that goes away while its preview plays stops it. Only the id is followed: a list that
	// is sent again (suggestions after any change in the room) hands each row a new copy of the
	// same song, which must not stop the preview.
	const id = $derived(song.id);
	$effect(() => {
		const playing = id;
		return () => preview.stopIf(playing);
	});
</script>

{#if preview.offers(song)}
	<button
		class="preview"
		class:on
		style:width="{size}px"
		style:height="{size}px"
		style:--progress="{progress * 100}%"
		aria-label={on ? m.preview_stop_label({ title: song.title }) : m.preview_play_label({ title: song.title })}
		aria-pressed={on}
		onclick={() => preview.toggle(song)}
	>
		<SongArt {song} size={size - 6} radius={9} />
		<span class="mark" aria-hidden="true">
			{#if on}<Square size={14} fill="currentColor" />{:else}<Play size={14} fill="currentColor" />{/if}
		</span>
	</button>
{:else}
	<span class="plain" style:width="{size}px" style:height="{size}px"><SongArt {song} size={size - 6} radius={9} /></span>
{/if}

<style>
	.preview,
	.plain {
		position: relative;
		flex: none;
		display: grid;
		place-items: center;
		min-width: var(--tap);
		min-height: var(--tap);
		padding: 0;
		border: none;
		border-radius: 12px;
		background: none;
	}
	.preview.on {
		background: conic-gradient(var(--accent) 0 var(--progress), var(--border-strong) var(--progress) 100%);
	}
	.preview:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.mark {
		position: absolute;
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 50%;
		background: var(--scrim);
		color: var(--text);
	}
	.on .mark {
		background: color-mix(in srgb, var(--bg) 75%, transparent);
	}
</style>
