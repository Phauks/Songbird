<script lang="ts">
	import type { Song } from '#lib/core/songs.ts';

	let { song, size = 44, radius = 10, glow = false }: { song: Song; size?: number; radius?: number; glow?: boolean } =
		$props();
</script>

<div
	class="art"
	class:glow
	style:width="{size}px"
	style:height="{size}px"
	style:border-radius="{radius}px"
	style:background="linear-gradient(135deg, {song.colors[0]}, {song.colors[1]})"
	role="img"
	aria-label="Album art for {song.title}"
>
	{#if song.art}<img src={song.art} alt="" width={size} height={size} style:border-radius="{radius}px" />{/if}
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
