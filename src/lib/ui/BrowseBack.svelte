<script lang="ts">
	// Back for artist, album and song pages, just before the search box (approved "Loading and Back"
	// mockup, Trevor 2026-12-04: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-loading; "can we
	// put it next to the search bar? since normally you first got to places that way"). Shows only while
	// a page is open; goes to the page before, or back to where browsing started. Liked songs,
	// History and a playlist in Songs use the same arrow to go back to the library's list
	// (Trevor, 2026-12-09: these back buttons match the other back buttons next to search).
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { ChevronLeft } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	/** A library page is in front: only on the host screen, where Songs is a place. */
	const inLibrary = $derived(!browsing.current && hostPlace.current === 'songs' && hostPlace.library !== null);
</script>

{#if browsing.current || inLibrary}
	<button class="browseback" aria-label={m.browse_back()} onclick={() => (browsing.current ? browsing.back() : (hostPlace.library = null))}
		><ChevronLeft size={22} aria-hidden="true" /></button
	>
{/if}

<style>
	/* As tall as the search box beside it, and square. */
	.browseback {
		flex: none;
		align-self: stretch;
		aspect-ratio: 1;
		min-width: var(--tap);
		min-height: var(--tap);
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: var(--radius);
		background: var(--btn-fill);
		color: var(--text);
		cursor: pointer;
	}
	@media (hover: hover) {
		.browseback:hover {
			background: var(--btn-fill-hover);
		}
	}
</style>
