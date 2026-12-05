<script lang="ts">
	// Back for artist, album and song pages, just before the search box (approved "Loading and Back"
	// mockup, Trevor 2026-12-04: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-loading; "can we
	// put it next to the search bar? since normally you first got to places that way"). Shows only while
	// a page is open; goes to the page before, or back to where browsing started.
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { ChevronLeft } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
</script>

{#if browsing.current}
	<button class="browseback" aria-label={m.browse_back()} onclick={() => browsing.back()}><ChevronLeft size={22} aria-hidden="true" /></button>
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
		border: 2px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--text);
		cursor: pointer;
	}
	.browseback:hover,
	.browseback:focus-visible {
		border-color: var(--border-strong);
	}
</style>
