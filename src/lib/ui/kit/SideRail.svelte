<!--
	The side menu on wide screens (900px and up): the logo at the top, a screen's places under it and
	a few things at its foot. The host screen (HostMenu.svelte, approved side-menu mockup, Trevor
	2026-12-04) and the guest page (GuestMenu.svelte) both use it, so they look alike. Below 900px it
	is hidden and each screen shows its own narrow navigation. Places go in as RailPlace parts.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import BrandBar from './BrandBar.svelte';

	let { label, places, foot }: { label: string; places: Snippet; foot?: Snippet } = $props();
</script>

<div class="railroom" aria-hidden="true"></div>
<nav class="rail" aria-label={label}>
	<div class="brand"><BrandBar tag="div" /></div>
	<div class="places">{@render places()}</div>
	{#if foot}<div class="foot">{@render foot()}</div>{/if}
</nav>

<style>
	/* The menu is fixed, not sticky: Chrome redraws a sticky menu at a slightly different pixel
	   while the page scrolls under Windows display scaling (125%, 150%), so its icons shook
	   (Trevor, 2026-12-04). This empty box keeps its place in the page. */
	.railroom {
		width: 256px;
		flex: none;
	}
	.rail {
		position: fixed;
		top: 0;
		inset-inline-start: 0;
		z-index: 5;
		width: 256px;
		flex: none;
		box-sizing: border-box;
		height: 100dvh;
		overflow-y: auto;
		padding: 0 14px 22px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		background: var(--menu-bg);
		border-inline-end: 1px solid var(--border);
	}
	/* The logo bar spans the menu's full width, so the logo lines up with the top bar beside it and
	   sits where every other screen has it (BrandBar). */
	.brand {
		margin-inline: -14px;
	}
	.places,
	.foot {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.places {
		margin-top: 6px;
	}
	.foot {
		margin-top: auto;
		padding-top: 12px;
	}
	@media (max-width: 899px) {
		.rail,
		.railroom {
			display: none;
		}
	}
</style>
