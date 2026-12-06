<script lang="ts">
	// Liked songs' cover at any size: a filled heart on the pink-to-violet tile, the same look as its
	// tile on the Songs place (LibraryPlace.svelte). Used beside PlaylistCover in Save to playlist.
	import { Heart } from '#lib/ui/icons.ts';

	let { size = 56 }: { size?: number } = $props();
</script>

<span class="liked" style:--size={`${size}px`} aria-hidden="true"><Heart size={Math.round(size * 0.46)} fill="currentColor" /></span>

<style>
	.liked {
		flex: none;
		width: var(--size);
		height: var(--size);
		display: grid;
		place-items: center;
		border-radius: calc(var(--size) * 0.14);
		color: var(--text);
		background: linear-gradient(135deg, var(--accent), var(--violet));
	}
</style>
