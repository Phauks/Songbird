<script lang="ts">
	// Discover: song lists nobody in the room made, and suggestions (approved Discover mockup,
	// Trevor 2026-12-05: "create a discover in the left side bar for charts and other non-user
	// created playlists and sources. while songs should be devoted to history, liked songs, and
	// playlists"; https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-discover). Suggestions
	// first (each screen draws its own: the host's room lists, a guest's For you), then Charts,
	// Playlists for singing and Genres. A place on the host screen, the first tab on guest devices.
	import type { Snippet } from 'svelte';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import ChartList from '#lib/ui/ChartList.svelte';
	import DiscoverLists from '#lib/ui/DiscoverLists.svelte';

	let { actions, suggestions }: { actions: SongActions; suggestions?: Snippet } = $props();
</script>

<div class="discover">
	{#if suggestions}<div class="slot card">{@render suggestions()}</div>{/if}
	<div class="slot card" data-card="charts" tabindex="-1"><ChartList {actions} /></div>
	<div class="slot card"><DiscoverLists kind="playlists" /></div>
	<div class="slot card"><DiscoverLists kind="genres" /></div>
</div>

<style>
	.discover {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		min-width: 0;
	}
	.slot {
		min-width: 0;
	}
	/* Phones: a little less padding, so rows keep their room (mockup). */
	@media (max-width: 640px) {
		.slot {
			padding: 0.75rem;
		}
	}
</style>
