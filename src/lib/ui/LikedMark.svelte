<script lang="ts">
	// A small filled heart beside a liked song, wherever the song shows (Trevor, 2026-12-05: "If
	// liked, show it as liked"). Liking and unliking stay in the song's "..." menu.
	import { Heart } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
</script>

<span class="liked" role="img" aria-label={m.song_liked_mark()}><Heart size={16} fill="currentColor" aria-hidden="true" /></span>

<style>
	.liked {
		flex: none;
		display: inline-grid;
		place-items: center;
		color: var(--pink);
	}
</style>
