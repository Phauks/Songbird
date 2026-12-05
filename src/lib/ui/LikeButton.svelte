<script lang="ts">
	// The heart beside every song: outlined, or filled pink while the song is liked; a tap turns it
	// on or off (Trevor, 2026-12-05: "instead of hiding liking songs, can we just have the heart next
	// to them all like when it is liked, for easy on and off"). Used by song rows (search, pages,
	// Liked songs, History, playlists) and queue rows.
	import { Heart } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { title, liked, onclick }: { title: string; liked: boolean; onclick: () => void } = $props();
</script>

<button class="btn ghost icon like" class:on={liked} aria-pressed={liked} aria-label={m.song_like_label({ title })} {onclick}>
	<Heart size={20} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
</button>

<style>
	/* Just the heart, with no border or fill (Trevor, 2026-12-05: "I don't want heart to look like a
	   button, no border around it"); it keeps its full tap size. */
	.like {
		flex: none;
		border-color: transparent;
		background: transparent;
		color: var(--muted);
	}
	.like:hover {
		color: var(--text);
	}
	.like.on,
	.like.on:hover {
		color: var(--pink);
	}
</style>
