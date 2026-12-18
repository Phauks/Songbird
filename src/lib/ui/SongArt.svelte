<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { artFor } from '#lib/core/songs/art.ts';

	let { song, size = 44, radius = 10, glow = false }: { song: Song; size?: number; radius?: number; glow?: boolean } =
		$props();
	/** Art that failed to load (Cover Art Archive has no cover for some albums); the colours show instead. */
	let broken = $state('');
	// Saved songs carry no art (library.ts), so they show the relay's look-up (art.ts).
	const art = $derived(artFor(song));
</script>

<div
	class="art"
	class:glow
	style:width="{size}px"
	style:height="{size}px"
	style:border-radius="{radius}px"
	style:background="linear-gradient(135deg, {song.colors[0]}, {song.colors[1]})"
	role="img"
	aria-label={m.songart_label({ title: song.title })}
>
	{#if art && art !== broken}<img
			src={art}
			alt=""
			loading="lazy"
			decoding="async"
			width={size}
			height={size}
			style:border-radius="{radius}px"
			onerror={() => (broken = art ?? '')}
		/>{/if}
</div>

<style>
	.art {
		flex: none;
		overflow: hidden;
	}
	.glow {
		box-shadow: 0 16px 48px rgba(91, 43, 255, 0.45);
	}
	img {
		display: block;
		object-fit: cover;
	}
</style>
