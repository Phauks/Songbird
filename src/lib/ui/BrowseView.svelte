<script lang="ts">
	// Whatever Back steps through, under the search bar: an artist, album or song page
	// (BrowsePage), a list from Discover (SongListPage), a genre's artists (GenreArtists) or the
	// full suggestions list, which each screen draws itself (the host's room lists, a guest's For you).
	import type { Snippet } from 'svelte';
	import { isPage, type BrowseTarget } from '#lib/client/browse.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import BrowsePage from '#lib/ui/BrowsePage.svelte';
	import SongListPage from '#lib/ui/SongListPage.svelte';
	import GenreArtists from '#lib/ui/GenreArtists.svelte';

	let { target, actions, suggested }: { target: BrowseTarget; actions: SongActions; suggested?: Snippet } = $props();
</script>

{#if isPage(target)}
	<BrowsePage {target} {actions} />
{:else if target.kind === 'suggested'}
	{@render suggested?.()}
{:else if target.kind === 'tag'}
	<GenreArtists name={target.id} />
{:else}
	<SongListPage kind={target.kind} id={target.id} {actions} />
{/if}
